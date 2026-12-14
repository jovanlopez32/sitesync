import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, ROOT, ENV_PATH } from './env.js';

export { ROOT };

const CONFIG_PATH = path.join(ROOT, 'config.json');
const STATE_PATH = path.join(ROOT, 'state.json');

// Entornos disponibles. Cada uno se configura en .env con su prefijo
// (LIVE_HOST, STAGE_HOST, ...). Los valores de aquí son solo el default,
// para que baste con poner usuario y contraseña en el .env.
export const ENVIRONMENTS = {
  live: {
    label: 'live (production)',
    prefix: 'LIVE',
    defaults: {
      host: 'pdx-ftp-prd-001.ari.network',
      protocol: 'ftps',
      port: 21,
      remoteRoot: '/WebSites',
    },
  },
  stage: {
    label: 'stage (testing)',
    prefix: 'STAGE',
    defaults: {
      host: 'pdx-ftp-stg-001.ari.network',
      protocol: 'ftps',
      port: 21,
      remoteRoot: '/stage',
    },
  },
};

export const ENVIRONMENT_NAMES = Object.keys(ENVIRONMENTS);

const GENERAL_DEFAULTS = {
  localRoot: 'sites',
  devPort: 3000,
  buildCommand: '',
  ignore: ['node_modules', '.git', '.DS_Store', 'Thumbs.db'],
  rejectUnauthorized: true,
};

const DEFAULT_PORT = { ftps: 21, ftp: 21, sftp: 22 };

function pick(env, ...keys) {
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

function toBool(value, fallback) {
  if (value === undefined) return fallback;
  return !['0', 'false', 'no', 'off'].includes(String(value).toLowerCase());
}

function readLegacyConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`config.json is not valid JSON: ${err.message}`);
  }
}

export function resolveEnvName(envArg) {
  const name = (envArg ?? readState().activeEnv ?? '').toLowerCase();
  if (!name) {
    throw new Error(
      `No active environment. Run: node src/cli.js init <${ENVIRONMENT_NAMES.join('|')}> <folder>`,
    );
  }
  if (!ENVIRONMENTS[name]) {
    throw new Error(
      `Unknown environment: "${envArg}". Valid environments: ${ENVIRONMENT_NAMES.join(', ')}`,
    );
  }
  return name;
}

// Arma la configuración de un entorno: defaults < config.json (heredado) < .env
export function loadConfig(envName) {
  const name = resolveEnvName(envName);
  const { prefix, defaults, label } = ENVIRONMENTS[name];
  const env = loadEnv();
  const legacy = readLegacyConfig();

  const protocol = String(
    pick(env, `${prefix}_PROTOCOL`, 'SITESYNC_PROTOCOL') ??
      legacy.protocol ??
      defaults.protocol,
  ).toLowerCase();

  if (!['ftps', 'ftp', 'sftp'].includes(protocol)) {
    throw new Error(`Unsupported protocol: "${protocol}". Use ftps, ftp or sftp.`);
  }

  const cfg = {
    ...GENERAL_DEFAULTS,
    ...legacy,
    envName: name,
    envLabel: label,
    protocol,
    host: pick(env, `${prefix}_HOST`) ?? legacy.host ?? defaults.host,
    port: Number(
      pick(env, `${prefix}_PORT`) ?? legacy.port ?? defaults.port ?? DEFAULT_PORT[protocol],
    ),
    username: pick(env, `${prefix}_USER`, 'SITESYNC_USER') ?? legacy.username,
    password: pick(env, `${prefix}_PASSWORD`, 'SITESYNC_PASSWORD') ?? legacy.password,
    privateKeyPath:
      pick(env, `${prefix}_PRIVATE_KEY`, 'SITESYNC_PRIVATE_KEY') ?? legacy.privateKeyPath ?? '',
    remoteRoot: pick(env, `${prefix}_REMOTE_ROOT`) ?? legacy.remoteRoot ?? defaults.remoteRoot,
    localRoot:
      pick(env, 'SITESYNC_LOCAL_ROOT') ?? legacy.localRoot ?? GENERAL_DEFAULTS.localRoot,
    devPort: Number(
      pick(env, 'SITESYNC_DEV_PORT') ?? legacy.devPort ?? GENERAL_DEFAULTS.devPort,
    ),
    buildCommand:
      pick(env, 'SITESYNC_BUILD_COMMAND') ?? legacy.buildCommand ?? GENERAL_DEFAULTS.buildCommand,
    caFile: pick(env, `${prefix}_CA_FILE`, 'SITESYNC_CA_FILE') ?? legacy.caFile ?? '',
    rejectUnauthorized: toBool(
      pick(env, `${prefix}_REJECT_UNAUTHORIZED`, 'SITESYNC_REJECT_UNAUTHORIZED'),
      legacy.rejectUnauthorized ?? GENERAL_DEFAULTS.rejectUnauthorized,
    ),
  };

  const ignoreRaw = pick(env, 'SITESYNC_IGNORE');
  if (ignoreRaw) {
    cfg.ignore = ignoreRaw.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (Array.isArray(legacy.ignore)) {
    cfg.ignore = legacy.ignore;
  }

  const falta = [];
  if (!cfg.host) falta.push(`${prefix}_HOST`);
  if (!cfg.username) falta.push(`${prefix}_USER (or SITESYNC_USER)`);
  if (!cfg.password && !cfg.privateKeyPath) {
    falta.push(`${prefix}_PASSWORD (or SITESYNC_PASSWORD)`);
  }
  if (falta.length) {
    const pista = fs.existsSync(ENV_PATH)
      ? `Missing in ${ENV_PATH}: ${falta.join(', ')}`
      : `${ENV_PATH} does not exist. Copy .env.example to .env and fill in: ${falta.join(', ')}`;
    throw new Error(pista);
  }

  cfg.localRoot = path.resolve(ROOT, cfg.localRoot);
  return cfg;
}

export function readState() {
  if (!fs.existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

export function setActiveSite(folder, envName) {
  fs.writeFileSync(
    STATE_PATH,
    JSON.stringify({ activeSite: folder, activeEnv: envName }, null, 2),
  );
}

export function resolveSiteName(folderArg) {
  const name = folderArg ?? readState().activeSite;
  if (!name) {
    throw new Error(
      `No active site. Run: node src/cli.js init <${ENVIRONMENT_NAMES.join('|')}> <folder>`,
    );
  }
  // Evita rutas raras como ../algo o a/b
  if (!/^[\w.-]+$/.test(name)) {
    throw new Error(`Invalid folder name: "${name}"`);
  }
  return name;
}

// Cada entorno guarda el sitio en su propia carpeta: sites/<entorno>/<carpeta>
export function siteDirFor(cfg, folder) {
  return path.join(cfg.localRoot, cfg.envName, folder);
}
