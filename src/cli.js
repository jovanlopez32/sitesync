#!/usr/bin/env node
import { Command } from 'commander';
import {
  loadConfig,
  resolveSiteName,
  readState,
  siteDirFor,
  ENVIRONMENTS,
  ENVIRONMENT_NAMES,
} from './config.js';
import { initSite } from './init.js';
import { startDev } from './dev.js';
import { uploadSite } from './upload.js';

async function run(fn) {
  try {
    await fn();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}

const ENV_LIST = ENVIRONMENT_NAMES.join('|');

function esEntorno(value) {
  return value !== undefined && ENVIRONMENT_NAMES.includes(String(value).toLowerCase());
}

// Permite escribir el entorno y la carpeta en cualquiera de estas formas:
//   upload                  -> entorno y carpeta activos
//   upload stage            -> entorno stage, carpeta activa
//   upload mi-sitio         -> entorno activo, carpeta mi-sitio
//   upload stage mi-sitio   -> ambos
//   upload -e stage         -> igual que "upload stage"
function resolveArgs(a, b, opts = {}) {
  if (b !== undefined) return { env: a, folder: b };
  if (esEntorno(a)) return { env: a, folder: undefined };
  return { env: opts.env, folder: a };
}

const program = new Command();

program
  .name('sitesync')
  .description('Baja un sitio por FTPS/SFTP, lo edita con recarga en vivo y sube solo los cambios')
  .version('0.2.0');

program
  .command('init')
  .description('Descarga (o actualiza) una carpeta del servidor y la deja como sitio activo')
  .argument('<entorno>', `entorno: ${ENV_LIST}`)
  .argument('<carpeta>', 'carpeta dentro de remoteRoot, p. ej. fedtraining1')
  .option('-f, --force', 'vuelve a descargar todo, sin preguntar')
  .option('-y, --yes', 'responde Y automáticamente a "¿quieres actualizarlos?"')
  .action((entorno, carpeta, opts) =>
    run(() =>
      initSite(loadConfig(entorno), resolveSiteName(carpeta), {
        force: opts.force,
        yes: opts.yes,
      }),
    ),
  );

program
  .command('dev')
  .description('Levanta el servidor local con recarga en vivo')
  .argument('[entorno]', `entorno: ${ENV_LIST} (por defecto, el activo)`)
  .argument('[carpeta]', 'sitio a levantar (por defecto, el activo)')
  .option('-e, --env <entorno>', `entorno: ${ENV_LIST}`)
  .action((entorno, carpeta, opts) =>
    run(() => {
      const { env, folder } = resolveArgs(entorno, carpeta, opts);
      const cfg = loadConfig(env);
      return startDev(cfg, resolveSiteName(folder));
    }),
  );

program
  .command('upload')
  .description('Sube al servidor solo los archivos que cambiaron')
  .argument('[entorno]', `entorno: ${ENV_LIST} (por defecto, el activo)`)
  .argument('[carpeta]', 'sitio a subir (por defecto, el activo)')
  .option('-e, --env <entorno>', `entorno: ${ENV_LIST}`)
  .option('-y, --yes', 'no pide confirmación al subir a live')
  .action((entorno, carpeta, opts) =>
    run(() => {
      const { env, folder } = resolveArgs(entorno, carpeta, opts);
      const cfg = loadConfig(env);
      return uploadSite(cfg, resolveSiteName(folder), { yes: opts.yes });
    }),
  );

program
  .command('status')
  .description('Muestra el sitio activo y la configuración de cada entorno')
  .action(() =>
    run(() => {
      const state = readState();
      console.log(
        state.activeSite
          ? `Sitio activo: ${state.activeEnv ?? '?'}/${state.activeSite}`
          : 'No hay sitio activo.',
      );

      console.log('\nEntornos:');
      for (const name of ENVIRONMENT_NAMES) {
        const { label } = ENVIRONMENTS[name];
        const marca = name === state.activeEnv ? '*' : ' ';
        try {
          const cfg = loadConfig(name);
          console.log(
            `${marca} ${name.padEnd(6)} ${label}\n` +
              `    ${cfg.protocol.toUpperCase()}  ${cfg.username}@${cfg.host}:${cfg.port}  remoteRoot=${cfg.remoteRoot}`,
          );
          if (state.activeSite && name === state.activeEnv) {
            console.log(`    local: ${siteDirFor(cfg, state.activeSite)}`);
          }
        } catch (err) {
          console.log(`${marca} ${name.padEnd(6)} ${label}\n    sin configurar: ${err.message}`);
        }
      }
    }),
  );

program.parseAsync(process.argv);
