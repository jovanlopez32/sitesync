import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import posix from 'node:path/posix';
import { connect, listTree } from './transfer.js';
import { siteDirFor, hint } from './config.js';
import {
  buildHashes,
  readManifest,
  writeManifest,
  readRemoteIndex,
  writeRemoteIndex,
} from './manifest.js';
import { confirm } from './prompt.js';
import { compilarLess, tieneLess } from './styles.js';

// Sube solo los archivos que cambiaron desde la última sincronización.
export async function uploadSite(cfg, folder, { yes = false } = {}) {
  const siteDir = siteDirFor(cfg, folder);
  if (!fs.existsSync(siteDir)) {
    throw new Error(`${folder} is not downloaded yet. Run: ${hint(cfg, 'init', folder)}`);
  }

  console.log(`Site: ${cfg.envName}/${folder}   (${cfg.envLabel})`);

  if (cfg.buildCommand) {
    console.log(`Running build: ${cfg.buildCommand}`);
    execSync(cfg.buildCommand, { cwd: siteDir, stdio: 'inherit' });
  }

  // El CSS que sirve el servidor sale del LESS, asi que se compila antes de
  // subir: lo que mandas es lo que armaste, no un compilado viejo. Si el LESS
  // esta roto no se sube nada, para no dejar el sitio con un CSS a medias.
  if (tieneLess(siteDir)) {
    const r = await compilarLess(siteDir);
    if (!r.ok) {
      throw new Error(
        `LESS failed, nothing was uploaded: ${r.donde ? r.donde + ': ' : ''}${r.error}`,
      );
    }
    console.log(`LESS compiled: less/custom.less -> ${r.archivo} (${r.bytes} bytes)`);
  }

  const previous = readManifest(siteDir);
  const current = buildHashes(siteDir, cfg.ignore);
  const changed = Object.keys(current).filter((rel) => previous[rel] !== current[rel]);

  if (changed.length === 0) {
    console.log('Nothing to upload.');
    return;
  }

  console.log(`${changed.length} file(s) to upload to ${cfg.host}${posix.join(cfg.remoteRoot, folder)}:`);
  for (const rel of changed.slice(0, 15)) console.log(`   - ${rel}`);
  if (changed.length > 15) console.log(`   ... and ${changed.length - 15} more`);

  // Subir a producción se confirma siempre, salvo que se pase --yes
  if (cfg.envName === 'live' && !yes) {
    const ok = await confirm('\nThis uploads to PRODUCTION. Continue?', { defaultYes: false });
    if (!ok) {
      console.log('Cancelled. Nothing was uploaded.');
      return;
    }
  }

  const remoteDir = posix.join(cfg.remoteRoot, folder);
  const uploaded = {};
  const createdDirs = new Set();

  const client = await connect(cfg);
  try {
    for (const rel of changed) {
      const remotePath = posix.join(remoteDir, rel);
      const remoteParent = posix.dirname(remotePath);

      if (!createdDirs.has(remoteParent)) {
        await client.ensureDir(remoteParent);
        createdDirs.add(remoteParent);
      }

      await client.upload(path.join(siteDir, rel), remotePath);
      uploaded[rel] = current[rel];
      console.log(`  ↑ ${rel}`);
    }

    // El servidor le pone fecha nueva a cada archivo que subimos. Si eso no se
    // anota, el siguiente pull los reportaria como "outdated" aunque sean los
    // mismos que acabamos de mandar.
    try {
      const remoteFiles = await listTree(client, remoteDir, cfg.ignore);
      const index = readRemoteIndex(siteDir);
      const subidos = new Set(Object.keys(uploaded));
      for (const file of remoteFiles) {
        if (subidos.has(file.path)) {
          index[file.path] = { size: file.size, modifiedAt: file.modifiedAt };
        }
      }
      writeRemoteIndex(siteDir, index);
    } catch (err) {
      console.log(`Note: could not refresh the remote index (${err.message.split('\n')[0]}).`);
    }
  } finally {
    // Guardamos lo que sí se subió, aunque haya fallado a la mitad.
    // La siguiente vez solo se reintenta lo que falta.
    writeManifest(siteDir, { ...previous, ...uploaded });
    await client.end();
  }

  console.log(`Done: ${changed.length} file(s) uploaded to ${cfg.envName}.`);
}
