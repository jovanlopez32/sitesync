import fs from 'node:fs';
import posix from 'node:path/posix';
import * as ftp from 'basic-ftp';
import SftpClient from 'ssh2-sftp-client';
import type { SftpConnectConfig } from 'ssh2-sftp-client';
import { buildSecureOptions } from './tlsca.ts';
import { mensajeDeError } from './errors.ts';
import type { Config, RemoteEntry, RemoteFile, RemoteKind, TransferClient } from './types.ts';

// Capa común sobre FTP/FTPS (basic-ftp) y SFTP (ssh2-sftp-client).
// Todos los adaptadores exponen la misma interfaz (TransferClient):
//   exists(ruta)            -> 'd' | '-' | false
//   list(dir)               -> RemoteEntry[]
//   download(remoto, local)
//   upload(local, remoto)
//   ensureDir(dir)
//   end()

function isHidden(name: string): boolean {
  return name === '.' || name === '..';
}

async function createFtpAdapter(cfg: Config): Promise<TransferClient> {
  const client = new ftp.Client(30_000);
  client.ftp.verbose = false;

  await client.access({
    host: cfg.host,
    port: cfg.port,
    user: cfg.username,
    password: cfg.password,
    // "FTP explícito sobre TLS" en FileZilla equivale a secure: true
    secure: cfg.protocol === 'ftps',
    secureOptions: buildSecureOptions(cfg),
  });

  async function list(dir: string): Promise<RemoteEntry[]> {
    const entries = await client.list(dir);
    return entries
      .filter((e) => !isHidden(e.name))
      .map((e) => ({
        name: e.name,
        isDirectory: e.isDirectory,
        isFile: e.isFile,
        size: e.size,
        modifiedAt: e.modifiedAt ? e.modifiedAt.getTime() : null,
      }));
  }

  return {
    protocol: cfg.protocol,
    async exists(remotePath: string): Promise<RemoteKind> {
      const parent = posix.dirname(remotePath);
      const name = posix.basename(remotePath);
      try {
        const entries = await list(parent);
        const hit = entries.find((e) => e.name === name);
        if (!hit) return false;
        return hit.isDirectory ? 'd' : '-';
      } catch {
        return false;
      }
    },
    list,
    async download(remotePath: string, localPath: string): Promise<void> {
      await client.downloadTo(localPath, remotePath);
    },
    async upload(localPath: string, remotePath: string): Promise<void> {
      await client.uploadFrom(localPath, remotePath);
    },
    async ensureDir(dir: string): Promise<void> {
      await client.ensureDir(dir);
      // ensureDir deja el servidor dentro de la carpeta; volvemos a la raíz
      // para que las rutas absolutas siguientes no se dupliquen.
      await client.cd('/');
    },
    async end(): Promise<void> {
      client.close();
    },
  };
}

async function createSftpAdapter(cfg: Config): Promise<TransferClient> {
  const sftp = new SftpClient();
  const options: SftpConnectConfig = { host: cfg.host, port: cfg.port, username: cfg.username };

  if (cfg.privateKeyPath) {
    options.privateKey = fs.readFileSync(cfg.privateKeyPath);
  } else {
    options.password = cfg.password;
  }

  await sftp.connect(options);

  async function list(dir: string): Promise<RemoteEntry[]> {
    const entries = await sftp.list(dir);
    return entries
      .filter((e) => !isHidden(e.name))
      .map((e) => ({
        name: e.name,
        isDirectory: e.type === 'd',
        isFile: e.type === '-',
        size: e.size,
        modifiedAt: e.modifyTime ?? null,
      }));
  }

  return {
    protocol: 'sftp',
    exists: (remotePath: string) => sftp.exists(remotePath),
    list,
    download: async (remotePath: string, localPath: string) => {
      await sftp.fastGet(remotePath, localPath);
    },
    upload: async (localPath: string, remotePath: string) => {
      await sftp.fastPut(localPath, remotePath);
    },
    ensureDir: async (dir: string) => {
      await sftp.mkdir(dir, true);
    },
    end: async () => {
      await sftp.end();
    },
  };
}

export async function connect(cfg: Config): Promise<TransferClient> {
  try {
    return cfg.protocol === 'sftp'
      ? await createSftpAdapter(cfg)
      : await createFtpAdapter(cfg);
  } catch (err) {
    const prefijo = cfg.envName.toUpperCase();
    const mensaje = mensajeDeError(err);
    const esProblemaDeCertificado =
      cfg.protocol === 'ftps' &&
      /certificate|self.signed|unable to (verify|get local issuer)/i.test(mensaje);

    const extra = esProblemaDeCertificado
      ? '\nNode does not recognise who signed the server certificate. Two ways out, best first:' +
        `\n  1. Export your company CA to a .pem and point ${prefijo}_CA_FILE at it (see README).` +
        `\n  2. As a last resort, ${prefijo}_REJECT_UNAUTHORIZED=false (stops verifying the certificate).`
      : '';

    throw new Error(
      `Could not connect to ${cfg.host}:${cfg.port} over ${cfg.protocol.toUpperCase()}: ${mensaje}${extra}`,
    );
  }
}

// Recorre el árbol remoto y devuelve todos los archivos con tamaño y fecha.
export async function listTree(
  client: TransferClient,
  remoteDir: string,
  ignore: string[] = [],
): Promise<RemoteFile[]> {
  const files: RemoteFile[] = [];

  async function walk(dir: string, relBase: string): Promise<void> {
    const entries = await client.list(dir);
    for (const entry of entries) {
      if (ignore.includes(entry.name)) continue;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory) {
        await walk(posix.join(dir, entry.name), rel);
      } else if (entry.isFile) {
        files.push({ path: rel, size: entry.size, modifiedAt: entry.modifiedAt });
      }
    }
  }

  await walk(remoteDir, '');
  return files;
}
