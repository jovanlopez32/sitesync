import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import posix from 'node:path/posix';
import { connect, listTree } from './transfer.ts';
import { siteDirFor, hint } from './config.ts';
import {
  buildHashes,
  readManifest,
  writeManifest,
  readRemoteIndex,
  writeRemoteIndex,
} from './manifest.ts';
import { confirm } from './prompt.ts';
import { compilarLess, tieneLess } from './styles.ts';
import { primeraLinea } from './errors.ts';
import type { Config, Manifest } from './types.ts';

// Sube solo los archivos que cambiaron desde la última sincronización.
export async function uploadSite(
  cfg: Config,
  folder: string,
  { yes = false }: { yes?: boolean } = {},
): Promise<void> {
  const siteDir = siteDirFor(cfg, folder);
  if (!fs.existsSync(siteDir)) {
    throw new Error(`${folder} is not downloaded yet. Run: ${hint(cfg, 'init', folder)}`);
  }

  console.log(`Site: ${cfg.envName}/${folder}   (${cfg.envLabel})`);

  if (cfg.buildCommand) {
    console.log(`Running build: ${cfg.buildCommand}`);
    execSync(cfg.buildCommand, { cwd: siteDir, stdio: 'inherit' });
  }

  const previous = readManifest(siteDir);
  const current = buildHashes(siteDir, cfg.ignore);
  const editados = (hashes: Manifest): string[] =>
    Object.keys(hashes).filter((rel) => previous[rel] !== hashes[rel]);

  // Se suben los archivos que editaste tu, y nada mas.
  const changed = editados(current);

  // styles/styles.css no se manda nunca: la plataforma lo reconstruye sola en el
  // servidor unos minutos despues de recibir un .less, asi que mandar el nuestro
  // solo sirve para pelearse con ese build. Lo que si se hace es compilar para
  // revisar: si el LESS esta roto, mejor enterarte aqui que dejar al servidor
  // construyendo con un archivo que no compila.
  if (tieneLess(siteDir) && changed.some((rel) => rel.toLowerCase().endsWith('.less'))) {
    const r = await compilarLess(siteDir);
    if (!r.ok) {
      throw new Error(
        `LESS failed, nothing was uploaded: ${r.donde ? r.donde + ': ' : ''}${r.error}`,
      );
    }
    console.log(`LESS checks out (${r.bytes} bytes compiled in ${r.ms} ms)`);
  }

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
  const uploaded: Manifest = {};
  const createdDirs = new Set<string>();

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
      const hash = current[rel];
      if (hash !== undefined) uploaded[rel] = hash;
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
      console.log(`Note: could not refresh the remote index (${primeraLinea(err)}).`);
    }
  } finally {
    // Guardamos lo que sí se subió, aunque haya fallado a la mitad.
    // La siguiente vez solo se reintenta lo que falta.
    writeManifest(siteDir, { ...previous, ...uploaded });
    await client.end();
  }

  console.log(`Done: ${changed.length} file(s) uploaded to ${cfg.envName}.`);
}
