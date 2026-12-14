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
  if (files.length > max) console.log(`   ... y ${files.length - max} más`);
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

  console.log(`Entorno: ${cfg.envLabel}`);
  console.log(`Conectando a ${cfg.host}:${cfg.port} por ${cfg.protocol.toUpperCase()}...`);
  const client = await connect(cfg);

  try {
    const tipo = await client.exists(remoteDir);
    if (!tipo) throw new Error(`No existe la carpeta remota ${remoteDir}`);
    if (tipo !== 'd') throw new Error(`${remoteDir} no es una carpeta`);

    console.log(`Leyendo ${remoteDir}...`);
    const remoteFiles = await listTree(client, remoteDir, cfg.ignore);
    if (remoteFiles.length === 0) {
      console.log('La carpeta remota está vacía.');
    }

    let aBajar;

    if (!yaExiste || force) {
      if (force && yaExiste) console.log('--force: se vuelve a descargar todo.');
      console.log(`Descargando ${remoteFiles.length} archivo(s) -> ${siteDir}`);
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
        console.log(`La carpeta ${folder} ya está y está al día (${remoteFiles.length} archivo(s)).`);
        setActiveSite(folder, cfg.envName);
        writeRemoteIndex(siteDir, indexar(remoteFiles, [], indiceAnterior));
        console.log(`Sitio activo: ${cfg.envName}/${folder}`);
        console.log('Siguiente paso: sitesync dev');
        return;
      }

      console.log(`\nLa carpeta ${folder} ya existe en local, pero el servidor tiene cambios:`);
      if (nuevos.length) {
        console.log(`  ${nuevos.length} archivo(s) nuevo(s):`);
        listar(nuevos);
      }
      if (desactualizados.length) {
        console.log(`  ${desactualizados.length} archivo(s) desactualizado(s):`);
        listar(desactualizados);
      }
      if (enConflicto.length) {
        console.log(
          `\n  ⚠ ${enConflicto.length} de esos archivos los editaste en local y no los has subido.`,
        );
        console.log('    Si actualizas, se pierden tus cambios locales en:');
        listar(enConflicto);
      }

      const ok = yes || (await confirm('\n¿Quieres actualizarlos?', { defaultYes: true }));
      if (!ok) {
        console.log('No se descargó nada. La carpeta local queda igual.');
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
  console.log(`\nListo. Sitio activo: ${cfg.envName}/${folder}`);
  console.log(`Carpeta local: ${siteDir}`);
  console.log('Siguiente paso: sitesync dev');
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
  console.log(`\n⚠ ${bloqueados.length} archivo(s) que el servidor no deja bajar:`);
  for (const b of bloqueados.slice(0, 10)) console.log(`   - ${b.path}  (${b.message})`);
  if (bloqueados.length > 10) console.log(`   ... y ${bloqueados.length - 10} más`);
  console.log('  El resto del sitio sí se bajó. Esos archivos solo existen en el servidor.');
}
