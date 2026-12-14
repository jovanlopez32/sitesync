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
  .description('Download a site over FTPS/SFTP, edit it with live reload, and upload only what changed')
  .version('0.2.0');

program
  .command('init')
  .description('Download (or update) a folder from the server and make it the active site')
  .argument('<environment>', `environment: ${ENV_LIST}`)
  .argument('<folder>', 'folder inside remoteRoot, e.g. fedtraining1')
  .option('-f, --force', 'download everything again, without asking')
  .option('-y, --yes', 'answer Y automatically to "Do you want to update them?"')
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
  .description('Start the local server with live reload')
  .argument('[environment]', `environment: ${ENV_LIST} (default: the active one)`)
  .argument('[folder]', 'site to serve (default: the active one)')
  .option('-e, --env <environment>', `environment: ${ENV_LIST}`)
  .action((entorno, carpeta, opts) =>
    run(() => {
      const { env, folder } = resolveArgs(entorno, carpeta, opts);
      const cfg = loadConfig(env);
      return startDev(cfg, resolveSiteName(folder));
    }),
  );

program
  .command('upload')
  .description('Upload only the files that changed')
  .argument('[environment]', `environment: ${ENV_LIST} (default: the active one)`)
  .argument('[folder]', 'site to upload (default: the active one)')
  .option('-e, --env <environment>', `environment: ${ENV_LIST}`)
  .option('-y, --yes', 'skip the confirmation when uploading to live')
  .action((entorno, carpeta, opts) =>
    run(() => {
      const { env, folder } = resolveArgs(entorno, carpeta, opts);
      const cfg = loadConfig(env);
      return uploadSite(cfg, resolveSiteName(folder), { yes: opts.yes });
    }),
  );

program
  .command('status')
  .description('Show the active site and how each environment is configured')
  .action(() =>
    run(() => {
      const state = readState();
      console.log(
        state.activeSite
          ? `Active site: ${state.activeEnv ?? '?'}/${state.activeSite}`
          : 'No active site.',
      );

      console.log('\nEnvironments:');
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
          console.log(`${marca} ${name.padEnd(6)} ${label}\n    not configured: ${err.message}`);
        }
      }
    }),
  );

program.parseAsync(process.argv);
