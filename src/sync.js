import fs from 'node:fs';
import path from 'node:path';
import posix from 'node:path/posix';
import { connect, listTree } from './transfer.js';
import { siteDirFor, hint } from './config.js';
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

// Cabecera comun: deja claro, siempre, sobre que sitio se esta actuando.
function encabezado(cfg, site) {
  console.log(`Site: ${cfg.envName}/${site}   (${cfg.envLabel})`);
}

function yaBajado(siteDir) {
  return fs.existsSync(siteDir) && fs.readdirSync(siteDir).length > 0;
}

// Conecta y lista la carpeta remota. Si algo falla, cierra la conexion.
async function abrirRemoto(cfg, site) {
  const remoteDir = posix.join(cfg.remoteRoot, site);
  console.log(`Connecting to ${cfg.host}:${cfg.port} over ${cfg.protocol.toUpperCase()}...`);
  const client = await connect(cfg);
  try {
    const tipo = await client.exists(remoteDir);
    if (!tipo) throw new Error(`Remote folder ${remoteDir} does not exist`);
    if (tipo !== 'd') throw new Error(`${remoteDir} is not a folder`);
    console.log(`Reading ${remoteDir}...`);
    const remoteFiles = await listTree(client, remoteDir, cfg.ignore);
    return { client, remoteDir, remoteFiles };
  } catch (err) {
    await client.end();
    throw err;
  }
}

// init: baja un sitio por primera vez, en sites/<entorno>/<sitio>.
// Si ya esta bajado no toca nada: para eso esta pull.
export async function initSite(cfg, site, { force = false } = {}) {
  const siteDir = siteDirFor(cfg, site);

  if (yaBajado(siteDir) && !force) {
    throw new Error(
      `${site} is already downloaded in ${siteDir}\n` +
        `  To check it against the server:  ${hint(cfg, 'pull', site)}\n` +
        `  To download it again from zero:  ${hint(cfg, 'init', site, ' --force')}`,
    );
  }

  encabezado(cfg, site);
  const { client, remoteDir, remoteFiles } = await abrirRemoto(cfg, site);

  try {
    if (remoteFiles.length === 0) console.log('The remote folder is empty.');
    if (force) console.log('--force: downloading everything again.');
    console.log(`Downloading ${remoteFiles.length} file(s) -> ${siteDir}`);

    fs.mkdirSync(siteDir, { recursive: true });
    const bloqueados = await descargar(client, remoteDir, siteDir, remoteFiles);
    writeRemoteIndex(siteDir, indexar(remoteFiles, bloqueados, {}));
    avisarBloqueados(bloqueados);
  } finally {
    await client.end();
  }

  // Lo que acabamos de bajar es la base para detectar cambios despues
  writeManifest(siteDir, buildHashes(siteDir, cfg.ignore));
  console.log(`\nDone. Local folder: ${siteDir}`);
  console.log(`Next step: ${hint(cfg, 'dev', site)}`);
}

// pull: compara el sitio local contra el servidor y, si hay cambios, ofrece
// bajarlos. Con --check solo informa y no baja nada.
export async function pullSite(cfg, site, { yes = false, check = false } = {}) {
  const siteDir = siteDirFor(cfg, site);
  if (!yaBajado(siteDir)) {
    throw new Error(`${site} is not downloaded yet. Run: ${hint(cfg, 'init', site)}`);
  }

  encabezado(cfg, site);
  const indiceAnterior = readRemoteIndex(siteDir);
  const manifest = readManifest(siteDir);
  const { client, remoteDir, remoteFiles } = await abrirRemoto(cfg, site);

  try {
    const { nuevos, desactualizados, enConflicto } = classify(
      remoteFiles,
      siteDir,
      indiceAnterior,
      manifest,
    );

    if (nuevos.length === 0 && desactualizados.length === 0) {
      console.log(`Up to date with the server (${remoteFiles.length} file(s)).`);
      writeRemoteIndex(siteDir, indexar(remoteFiles, [], indiceAnterior));
      return;
    }

    console.log('\nThe server has changes:');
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
        `\n  \u26a0 ${enConflicto.length} of those are files you edited locally and have not uploaded.`,
      );
      console.log('    Updating will overwrite your local changes in:');
      listar(enConflicto);
    }

    if (check) {
      console.log(`\n--check: nothing was downloaded. To bring them down: ${hint(cfg, 'pull', site)}`);
      return;
    }

    const ok = yes || (await confirm('\nDo you want to update them?', { defaultYes: true }));
    if (!ok) {
      console.log('Nothing was downloaded. The local folder is unchanged.');
      return;
    }

    const aBajar = [...nuevos, ...desactualizados];
    const bloqueados = await descargar(client, remoteDir, siteDir, aBajar);
    writeRemoteIndex(siteDir, indexar(remoteFiles, bloqueados, indiceAnterior));
    avisarBloqueados(bloqueados);

    // Solo se re-anotan los archivos que de verdad se bajaron. Reconstruir el
    // manifiesto entero marcaria como sincronizados los archivos que editaste
    // en local y todavia no subes, y upload ya no los vería.
    const fallidos = new Set(bloqueados.map((b) => b.path));
    const bajados = aBajar.filter((f) => !fallidos.has(f.path));
    const hashes = { ...manifest };
    for (const file of bajados) {
      const localPath = path.join(siteDir, file.path.split('/').join(path.sep));
      if (fs.existsSync(localPath)) hashes[file.path] = hashFile(localPath);
    }
    writeManifest(siteDir, hashes);

    console.log(`\nDone: ${bajados.length} file(s) updated in ${siteDir}`);
  } finally {
    await client.end();
  }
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
