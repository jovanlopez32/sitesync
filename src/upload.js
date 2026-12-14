import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import posix from 'node:path/posix';
import { connect } from './transfer.js';
import { siteDirFor } from './config.js';
import { buildHashes, readManifest, writeManifest } from './manifest.js';
import { confirm } from './prompt.js';

// Sube solo los archivos que cambiaron desde la última sincronización.
export async function uploadSite(cfg, folder, { yes = false } = {}) {
  const siteDir = siteDirFor(cfg, folder);
  if (!fs.existsSync(siteDir)) {
    throw new Error(`No existe ${siteDir}. Primero: sitesync init ${cfg.envName} ${folder}`);
  }

  if (cfg.buildCommand) {
    console.log(`Ejecutando build: ${cfg.buildCommand}`);
    execSync(cfg.buildCommand, { cwd: siteDir, stdio: 'inherit' });
  }

  const previous = readManifest(siteDir);
  const current = buildHashes(siteDir, cfg.ignore);
  const changed = Object.keys(current).filter((rel) => previous[rel] !== current[rel]);

  if (changed.length === 0) {
    console.log('No hay cambios que subir.');
    return;
  }

  console.log(`Entorno: ${cfg.envLabel}`);
  console.log(`${changed.length} archivo(s) para subir a ${cfg.host}${posix.join(cfg.remoteRoot, folder)}:`);
  for (const rel of changed.slice(0, 15)) console.log(`   - ${rel}`);
  if (changed.length > 15) console.log(`   ... y ${changed.length - 15} más`);

  // Subir a producción se confirma siempre, salvo que se pase --yes
  if (cfg.envName === 'live' && !yes) {
    const ok = await confirm('\nEsto sube a PRODUCCIÓN. ¿Continuar?', { defaultYes: false });
    if (!ok) {
      console.log('Cancelado. No se subió nada.');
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
  } finally {
    // Guardamos lo que sí se subió, aunque haya fallado a la mitad.
    // La siguiente vez solo se reintenta lo que falta.
    writeManifest(siteDir, { ...previous, ...uploaded });
    await client.end();
  }

  console.log(`Listo: ${changed.length} archivo(s) subidos a ${cfg.envName}.`);
}
