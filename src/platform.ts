import fs from 'node:fs';
import path from 'node:path';
import posix from 'node:path/posix';
import { connect, listTree } from './transfer.ts';
import { platformDir } from './config.ts';
import { readRemoteIndex, writeRemoteIndex } from './manifest.ts';
import type { Config, RemoteIndex } from './types.ts';

// El LESS de la plataforma (platform-core-v7.1 y compania) no esta en la
// carpeta del sitio: vive una sola vez en el servidor, compartido por todos.
// custom.less lo importa, asi que sin el no hay forma de compilar en local.

export interface PlatformEstado {
  listo: boolean;
  archivos: number;
  dir: string;
}

// Cuenta lo que hay bajado de la plataforma, para que 'status' lo diga.
export function platformEstado(): PlatformEstado {
  const dir = platformDir();
  if (!fs.existsSync(dir)) return { listo: false, archivos: 0, dir };
  let archivos = 0;
  const recorrer = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) recorrer(path.join(d, e.name));
      else if (e.name.toLowerCase().endsWith('.less')) archivos += 1;
    }
  };
  recorrer(dir);
  return { listo: archivos > 0, archivos, dir };
}

export async function syncPlatform(
  cfg: Config,
  { force = false }: { force?: boolean } = {},
): Promise<void> {
  const destino = platformDir();
  const remoteDir = cfg.platformRemote;

  console.log(`Platform LESS: ${cfg.envName}${remoteDir} -> ${destino}`);
  console.log(`Connecting to ${cfg.host}:${cfg.port} over ${cfg.protocol.toUpperCase()}...`);
  const client = await connect(cfg);

  try {
    const tipo = await client.exists(remoteDir);
    if (!tipo) {
      throw new Error(
        `${remoteDir} does not exist on ${cfg.envName}.\n` +
          '  Only the live account has it; set SITESYNC_PLATFORM_ENV or SITESYNC_PLATFORM_REMOTE.',
      );
    }

    const remoteFiles = await listTree(client, remoteDir, cfg.ignore);
    const anterior: RemoteIndex = force ? {} : readRemoteIndex(destino);

    // Solo se baja lo que cambio de tamano o fecha: son 272 archivos.
    const pendientes = remoteFiles.filter((file) => {
      const local = path.join(destino, file.path.split('/').join(path.sep));
      if (!fs.existsSync(local)) return true;
      const previo = anterior[file.path];
      if (!previo) return true;
      return previo.size !== file.size || previo.modifiedAt !== file.modifiedAt;
    });

    if (pendientes.length === 0) {
      console.log(`Up to date (${remoteFiles.length} file(s)).`);
      return;
    }

    console.log(`Downloading ${pendientes.length} of ${remoteFiles.length} file(s)...`);
    let n = 0;
    for (const file of pendientes) {
      const local = path.join(destino, file.path.split('/').join(path.sep));
      fs.mkdirSync(path.dirname(local), { recursive: true });
      await client.download(posix.join(remoteDir, file.path), local);
      n += 1;
      if (n % 25 === 0 || n === pendientes.length) {
        console.log(`  ${n}/${pendientes.length}`);
      }
    }

    const index: RemoteIndex = {};
    for (const file of remoteFiles) {
      index[file.path] = { size: file.size, modifiedAt: file.modifiedAt };
    }
    writeRemoteIndex(destino, index);
    console.log(`Done: ${remoteFiles.length} file(s) in ${destino}`);
  } finally {
    await client.end();
  }
}
