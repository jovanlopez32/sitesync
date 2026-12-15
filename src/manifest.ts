import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Manifest, RemoteIndex } from './types.ts';

// Guarda el hash de cada archivo tal como quedó en el servidor la última vez
// que se bajó o se subió. Sirve para subir solo lo que cambió.
export const MANIFEST_NAME = '.sitesync-manifest.json';

// Guarda tamaño y fecha de cada archivo remoto en la última descarga.
// Sirve para saber si el servidor tiene algo más nuevo que lo local.
export const REMOTE_INDEX_NAME = '.sitesync-remote.json';

// El CSS que dev compila para el preview. Es interno a proposito: el servidor
// regenera styles/styles.css por su cuenta cada vez que le llega un .less, asi
// que el compilado local es solo para ver los cambios, no para subirlo.
export const PREVIEW_CSS_NAME = '.sitesync-preview.css';

export const INTERNAL_FILES = [MANIFEST_NAME, REMOTE_INDEX_NAME, PREVIEW_CSS_NAME];

export function hashFile(file: string): string {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

function walk(dir: string, ignore: string[], base: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignore.includes(entry.name) || INTERNAL_FILES.includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, ignore, base, out);
    } else if (entry.isFile()) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return out;
}

export function buildHashes(siteDir: string, ignore: string[]): Manifest {
  const hashes: Manifest = {};
  for (const rel of walk(siteDir, ignore, siteDir)) {
    hashes[rel] = hashFile(path.join(siteDir, rel));
  }
  return hashes;
}

function readJson<T extends object>(file: string): T {
  if (!fs.existsSync(file)) return {} as T;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return {} as T;
  }
}

export function readManifest(siteDir: string): Manifest {
  return readJson<Manifest>(path.join(siteDir, MANIFEST_NAME));
}

export function writeManifest(siteDir: string, hashes: Manifest): void {
  fs.writeFileSync(path.join(siteDir, MANIFEST_NAME), JSON.stringify(hashes, null, 2));
}

export function readRemoteIndex(siteDir: string): RemoteIndex {
  return readJson<RemoteIndex>(path.join(siteDir, REMOTE_INDEX_NAME));
}

export function writeRemoteIndex(siteDir: string, index: RemoteIndex): void {
  fs.writeFileSync(path.join(siteDir, REMOTE_INDEX_NAME), JSON.stringify(index, null, 2));
}
