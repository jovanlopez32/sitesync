import fs from 'node:fs';
import posix from 'node:path/posix';
import * as ftp from 'basic-ftp';
import SftpClient from 'ssh2-sftp-client';
import { buildSecureOptions } from './tlsca.js';

// Capa común sobre FTP/FTPS (basic-ftp) y SFTP (ssh2-sftp-client).
// Todos los adaptadores exponen la misma interfaz:
//   exists(ruta)            -> 'd' | '-' | false
//   listTree(dir, ignore)   -> [{ path, size, modifiedAt }]  (rutas relativas a dir)
//   download(remoto, local)
//   upload(local, remoto)
//   ensureDir(dir)
//   end()

function isHidden(name) {
  return name === '.' || name === '..';
}

async function createFtpAdapter(cfg) {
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

  async function list(dir) {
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
    async exists(remotePath) {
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
    async download(remotePath, localPath) {
      await client.downloadTo(localPath, remotePath);
    },
    async upload(localPath, remotePath) {
      await client.uploadFrom(localPath, remotePath);
    },
    async ensureDir(dir) {
      await client.ensureDir(dir);
      // ensureDir deja el servidor dentro de la carpeta; volvemos a la raíz
      // para que las rutas absolutas siguientes no se dupliquen.
      await client.cd('/');
    },
    async end() {
      client.close();
    },
  };
}

async function createSftpAdapter(cfg) {
  const sftp = new SftpClient();
  const options = { host: cfg.host, port: cfg.port, username: cfg.username };

  if (cfg.privateKeyPath) {
    options.privateKey = fs.readFileSync(cfg.privateKeyPath);
  } else {
    options.password = cfg.password;
  }

  await sftp.connect(options);

  async function list(dir) {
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
    exists: (remotePath) => sftp.exists(remotePath),
    list,
    download: (remotePath, localPath) => sftp.fastGet(remotePath, localPath),
    upload: (localPath, remotePath) => sftp.fastPut(localPath, remotePath),
    ensureDir: (dir) => sftp.mkdir(dir, true),
    end: () => sftp.end(),
  };
}

export async function connect(cfg) {
  try {
    return cfg.protocol === 'sftp'
      ? await createSftpAdapter(cfg)
      : await createFtpAdapter(cfg);
  } catch (err) {
    const prefijo = cfg.envName.toUpperCase();
    const esProblemaDeCertificado =
      cfg.protocol === 'ftps' &&
      /certificate|self.signed|unable to (verify|get local issuer)/i.test(err.message);

    const extra = esProblemaDeCertificado
      ? '\nNode no reconoce quién firmó el certificado del servidor. Dos salidas, de mejor a peor:' +
        `\n  1. Exporta la CA de tu empresa a un .pem y apúntalo con ${prefijo}_CA_FILE (ver README).` +
        `\n  2. Como último recurso, ${prefijo}_REJECT_UNAUTHORIZED=false (deja de verificar el certificado).`
      : '';

    throw new Error(
      `No se pudo conectar a ${cfg.host}:${cfg.port} por ${cfg.protocol.toUpperCase()}: ${err.message}${extra}`,
    );
  }
}

// Recorre el árbol remoto y devuelve todos los archivos con tamaño y fecha.
export async function listTree(client, remoteDir, ignore = []) {
  const files = [];

  async function walk(dir, relBase) {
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
