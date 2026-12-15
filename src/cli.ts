#!/usr/bin/env node
import posix from 'node:path/posix';
import { Command } from 'commander';
import {
  loadConfig,
  resolveEnvFor,
  validateSiteName,
  localSites,
  sitesRoot,
  siteDirFor,
  ENVIRONMENTS,
  ENVIRONMENT_NAMES,
  DEFAULT_ENVIRONMENT,
} from './config.ts';
import { initSite, pullSite } from './sync.ts';
import { syncPlatform, platformEstado } from './platform.ts';
import { startDev } from './dev.ts';
import { uploadSite } from './upload.ts';
import { mensajeDeError } from './errors.ts';
import type { Config } from './types.ts';

// Las opciones que commander entrega a cada comando. --stage y --live las lleva
// cualquiera de ellos; el resto son propias.
interface EnvOptions {
  stage?: boolean;
  live?: boolean;
}
type InitOptions = EnvOptions & { force?: boolean };
type DevCommandOptions = EnvOptions & {
  open?: boolean;
  port?: string;
  proxy?: boolean;
  upstream?: string;
  endpoints?: string;
};
type UploadOptions = EnvOptions & { yes?: boolean };
type PullOptions = EnvOptions & { yes?: boolean; check?: boolean };

// Cada comando devuelve lo suyo (dev devuelve el servidor); aqui solo
// interesa esperar a que termine y traducir el error a un mensaje y un codigo.
async function run(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`Error: ${mensajeDeError(err)}`);
    process.exitCode = 1;
  }
}

// Todos los comandos se usan igual: reciben el nombre del sitio, y el entorno
// sale de donde ya este bajado (o de stage, si es la primera vez).
function resolver(siteArg: string, opts: EnvOptions): { site: string; cfg: Config } {
  const site = validateSiteName(siteArg);
  return { site, cfg: loadConfig(resolveEnvFor(site, opts)) };
}

function conEntorno(command: Command): Command {
  return command
    .option('--stage', 'use the stage (testing) environment')
    .option('--live', 'use the live (production) environment');
}

const program = new Command();

program
  .name('sitesync')
  .description('Download a site over FTPS/SFTP, edit it with live reload, and upload only what changed')
  .version('0.3.0')
  .addHelpText(
    'after',
    `
Every command takes the site name:

  sitesync init fedtraining3      download it
  sitesync dev fedtraining3       serve it locally and open Chrome
  sitesync upload fedtraining3    upload what you changed
  sitesync pull fedtraining3      check it against the server
  sitesync status                 list what you have downloaded

The environment comes from where the site already is (sites/stage or
sites/live). A site that is not downloaded yet defaults to ${DEFAULT_ENVIRONMENT};
pass --live to work against production.`,
  );

conEntorno(
  program
    .command('init')
    .description('Download a site from the server into sites/<environment>/<site>')
    .argument('<site>', 'folder name on the server, e.g. fedtraining3')
    .option('-f, --force', 'download it again from zero, even if it is already here'),
).action((site: string, opts: InitOptions) =>
  run(() => {
    const resuelto = resolver(site, opts);
    return initSite(resuelto.cfg, resuelto.site, { force: opts.force });
  }),
);

conEntorno(
  program
    .command('dev')
    .description('Serve a site locally with live reload and open it in Chrome')
    .argument('<site>', 'site to serve, e.g. fedtraining3')
    .option('-p, --port <number>', 'port for the local server')
    .option('--no-open', 'do not open the browser')
    .option('--no-proxy', 'do not fetch anything from the published site')
    .option('--upstream <url>', 'published site to fetch from, instead of the default')
    .option('--endpoints <url>', 'site that publishes the simulator endpoints'),
).action((site: string, opts: DevCommandOptions) =>
  run(() => {
    const resuelto = resolver(site, opts);
    return startDev(resuelto.cfg, resuelto.site, {
      open: opts.open,
      port: opts.port,
      proxy: opts.proxy,
      upstream: opts.upstream,
      endpoints: opts.endpoints,
    });
  }),
);

conEntorno(
  program
    .command('upload')
    .description('Upload only the files you changed in a site')
    .argument('<site>', 'site to upload, e.g. fedtraining3')
    .option('-y, --yes', 'skip the confirmation when uploading to live'),
).action((site: string, opts: UploadOptions) =>
  run(() => {
    const resuelto = resolver(site, opts);
    return uploadSite(resuelto.cfg, resuelto.site, { yes: opts.yes });
  }),
);

conEntorno(
  program
    .command('pull')
    .description('Check a site against the server and download what changed there')
    .argument('<site>', 'site to check, e.g. fedtraining3')
    .option('-n, --check', 'only report what changed, download nothing')
    .option('-y, --yes', 'answer Y automatically to "Do you want to update them?"'),
).action((site: string, opts: PullOptions) =>
  run(() => {
    const resuelto = resolver(site, opts);
    return pullSite(resuelto.cfg, resuelto.site, { yes: opts.yes, check: opts.check });
  }),
);

program
  .command('platform')
  .description("Download the platform's shared LESS, which custom.less imports to compile")
  .option('-f, --force', 'download it again from zero')
  .action((opts: { force?: boolean }) =>
    run(() => {
      const cfg = loadConfig(loadConfig(DEFAULT_ENVIRONMENT).platformEnv);
      return syncPlatform(cfg, { force: opts.force });
    }),
  );

program
  .command('status')
  .description('List the sites you have downloaded and how each environment is configured')
  .argument('[site]', 'show just this site')
  .action((site: string | undefined) =>
    run(() => {
      const sites = localSites();

      if (site) {
        const name = validateSiteName(site);
        const donde = ENVIRONMENT_NAMES.filter((env) => sites[env].includes(name));
        if (donde.length === 0) {
          console.log(`${name} is not downloaded. Run: sitesync init ${name}`);
          return;
        }
        for (const env of donde) {
          const cfg = loadConfig(env);
          console.log(`${env}/${name}`);
          console.log(`  local:  ${siteDirFor(cfg, name)}`);
          console.log(`  remote: ${cfg.host}${posix.join(cfg.remoteRoot, name)}`);
        }
        if (donde.length > 1) {
          console.log(`\nIt is downloaded from both, so commands need --${donde.join(' or --')}.`);
        }
        return;
      }

      console.log(`Sites downloaded in ${sitesRoot()}`);
      let total = 0;
      for (const env of ENVIRONMENT_NAMES) {
        total += sites[env].length;
        console.log(`  ${env.padEnd(6)} ${sites[env].length ? sites[env].join(', ') : '(none)'}`);
      }
      if (total === 0) console.log('\nNothing downloaded yet. Run: sitesync init <site>');

      const plat = platformEstado();
      console.log(
        plat.listo
          ? `  _platform  ${plat.archivos} shared .less file(s), used to compile custom.less`
          : '  _platform  not downloaded. Run: sitesync platform',
      );

      console.log('\nEnvironments:');
      for (const env of ENVIRONMENT_NAMES) {
        const { label } = ENVIRONMENTS[env];
        const marca = env === DEFAULT_ENVIRONMENT ? '*' : ' ';
        try {
          const cfg = loadConfig(env);
          console.log(
            `${marca} ${env.padEnd(6)} ${label}\n` +
              `    ${cfg.protocol.toUpperCase()}  ${cfg.username}@${cfg.host}:${cfg.port}  remoteRoot=${cfg.remoteRoot}`,
          );
        } catch (err) {
          console.log(`${marca} ${env.padEnd(6)} ${label}\n    not configured: ${mensajeDeError(err)}`);
        }
      }
      console.log('\n* default environment for a site that is not downloaded yet');
    }),
  );

await program.parseAsync(process.argv);
