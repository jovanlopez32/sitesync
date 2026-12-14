import fs from 'node:fs';
import path from 'node:path';
import posix from 'node:path/posix';
import { connect, listTree } from './transfer.js';
import { siteDirFor, setActiveSite } from './config.js';
import {
  buildHashes,
  hashFile,
  readManifest,
  writeManifest,
  readRemoteIndex,
  writeRemoteIndex,
} from './manifest.js';
import { confirm } from './prompt.js';

const MTIME_TOLERANCE_MS = 5000;

// Decide, archivo por archivo, qué hay que bajar.
//   nuevo          -> no está en local
//   desactualizado -> el servidor tiene otra versión
//   local          -> está editado en local y no se ha subido (se avisa antes de pisarlo)
function classify(remoteFiles, siteDir, remoteIndex, manifest) {
  const nuevos = [];
  const desactualizados = [];
  const enConflicto = [];

  for (const file of remoteFiles) {
    const localPath = path.join(siteDir, file.path.split('/').join(path.sep));

    const anterior = remoteIndex[file.path];

    if (!fs.existsSync(localPath)) {
      // Si ya sabemos que el servidor lo bloquea y no ha cambiado allá,
      // no tiene caso ofrecerlo otra vez en cada init.
      const bloqueadoIgual =
        anterior?.skipped === true &&
        anterior.size === file.size &&
        anterior.modifiedAt === file.modifiedAt;
      if (!bloqueadoIgual) nuevos.push(file);
      continue;
    }

    let cambioRemoto;

    if (anterior) {
      // Comparamos contra lo que había en el servidor en la última descarga
      cambioRemoto =
        anterior.size !== file.size ||
        (file.modifiedAt != null &&
          anterior.modifiedAt != null &&
          file.modifiedAt !== anterior.modifiedAt);
    } else {
      // Sin registro previo: comparamos con el archivo local
      const stat = fs.statSync(localPath);
      cambioRemoto =
        stat.size !== file.size ||
        (file.modifiedAt != null && file.modifiedAt > stat.mtimeMs + MTIME_TOLERANCE_MS);
    }

    if (!cambioRemoto) continue;

    const editadoEnLocal =
      manifest[file.path] !== undefined && manifest[file.path] !== hashFile(localPath);

    if (editadoEnLocal) enConflicto.push(file);
    desactualizados.push(file);
  }

  return { nuevos, desactualizados, enConflicto };
}

function listar(files, max = 15) {
  for (const file of files.slice(0, max)) console.log(`   - ${file.path}`);
  if (files.length > max) console.log(`   ... and ${files.length - max} more`);
}

async function descargar(client, remoteDir, siteDir, files) {
  const bloqueados = [];
  let n = 0;

  for (const file of files) {
    const localPath = path.join(siteDir, file.path.split('/').join(path.sep));
    n += 1;
    try {
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      await client.download(posix.join(remoteDir, file.path), localPath);
      console.log(`  ↓ [${n}/${files.length}] ${file.path}`);
    } catch (err) {
      // Un archivo que el servidor no deja bajar (550 banned, sin permiso...)
      // no debe tumbar toda la descarga: se anota y se sigue con el resto.
      bloqueados.push({ path: file.path, message: err.message.split('\n')[0] });
      console.log(`  ✗ [${n}/${files.length}] ${file.path}  -> ${err.message.split('\n')[0]}`);
      try {
        if (fs.existsSync(localPath) && fs.statSync(localPath).size === 0) fs.unlinkSync(localPath);
      } catch { /* da igual si no se puede borrar el archivo vacío */ }
    }
  }

  return bloqueados;
}

// Descarga (o actualiza) una carpeta del servidor en sites/<entorno>/<carpeta>
// y la deja como sitio activo.
export async function initSite(cfg, folder, { force = false, yes = false } = {}) {
  const siteDir = siteDirFor(cfg, folder);
  const remoteDir = posix.join(cfg.remoteRoot, folder);
  const yaExiste = fs.existsSync(siteDir) && fs.readdirSync(siteDir).length > 0;
  const indiceAnterior = readRemoteIndex(siteDir);

  console.log(`Environment: ${cfg.envLabel}`);
  console.log(`Connecting to ${cfg.host}:${cfg.port} over ${cfg.protocol.toUpperCase()}...`);
  const client = await connect(cfg);

  try {
    const tipo = await client.exists(remoteDir);
    if (!tipo) throw new Error(`Remote folder ${remoteDir} does not exist`);
    if (tipo !== 'd') throw new Error(`${remoteDir} is not a folder`);

    console.log(`Reading ${remoteDir}...`);
    const remoteFiles = await listTree(client, remoteDir, cfg.ignore);
    if (remoteFiles.length === 0) {
      console.log('The remote folder is empty.');
    }

    let aBajar;

    if (!yaExiste || force) {
      if (force && yaExiste) console.log('--force: downloading everything again.');
      console.log(`Downloading ${remoteFiles.length} file(s) -> ${siteDir}`);
      aBajar = remoteFiles;
    } else {
      const manifest = readManifest(siteDir);
      const { nuevos, desactualizados, enConflicto } = classify(
        remoteFiles,
        siteDir,
        indiceAnterior,
        manifest,
      );

      if (nuevos.length === 0 && desactualizados.length === 0) {
        console.log(`Folder ${folder} is already here and up to date (${remoteFiles.length} file(s)).`);
        setActiveSite(folder, cfg.envName);
        writeRemoteIndex(siteDir, indexar(remoteFiles, [], indiceAnterior));
        console.log(`Active site: ${cfg.envName}/${folder}`);
        console.log('Next step: node src/cli.js dev');
        return;
      }

      console.log(`\nFolder ${folder} already exists locally, but the server has changes:`);
      if (nuevos.length) {
        console.log(`  ${nuevos.length} new file(s):`);
        listar(nuevos);
      }
      if (desactualizados.length) {
        console.log(`  ${desactualizados.length} outdated file(s):`);
        listar(desactualizados);
      }
      if (enConflicto.length) {
        console.log(
          `\n  ⚠ ${enConflicto.length} of those are files you edited locally and have not uploaded.`,
        );
        console.log('    Updating will overwrite your local changes in:');
        listar(enConflicto);
      }

      const ok = yes || (await confirm('\nDo you want to update them?', { defaultYes: true }));
      if (!ok) {
        console.log('Nothing was downloaded. The local folder is unchanged.');
        setActiveSite(folder, cfg.envName);
        return;
      }

      aBajar = [...nuevos, ...desactualizados];
    }

    fs.mkdirSync(siteDir, { recursive: true });
    const bloqueados = await descargar(client, remoteDir, siteDir, aBajar);
    writeRemoteIndex(siteDir, indexar(remoteFiles, bloqueados, force ? {} : indiceAnterior));
    avisarBloqueados(bloqueados);
  } finally {
    await client.end();
  }

  // Lo que acabamos de bajar es la base para detectar cambios después
  writeManifest(siteDir, buildHashes(siteDir, cfg.ignore));
  setActiveSite(folder, cfg.envName);
  console.log(`\nDone. Active site: ${cfg.envName}/${folder}`);
  console.log(`Local folder: ${siteDir}`);
  console.log('Next step: node src/cli.js dev');
}

function indexar(remoteFiles, bloqueados = [], anterior = {}) {
  const rutasBloqueadas = new Set(bloqueados.map((b) => b.path));
  const index = {};

  for (const file of remoteFiles) {
    const entrada = { size: file.size, modifiedAt: file.modifiedAt };
    const previo = anterior[file.path];

    // Si ya estaba marcado como bloqueado y no cambió en el servidor, la marca
    // se conserva: si no, el archivo reaparecería como "nuevo" en cada init.
    const seguiaBloqueado =
      previo?.skipped === true &&
      previo.size === file.size &&
      previo.modifiedAt === file.modifiedAt;

    if (rutasBloqueadas.has(file.path) || seguiaBloqueado) entrada.skipped = true;
    index[file.path] = entrada;
  }

  return index;
}

function avisarBloqueados(bloqueados) {
  if (bloqueados.length === 0) return;
  console.log(`\n⚠ ${bloqueados.length} file(s) the server refuses to serve:`);
  for (const b of bloqueados.slice(0, 10)) console.log(`   - ${b.path}  (${b.message})`);
  if (bloqueados.length > 10) console.log(`   ... and ${bloqueados.length - 10} more`);
  console.log('  The rest of the site downloaded fine. Those files exist only on the server.');
}
