import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, ROOT, ENV_PATH } from './env.ts';
import { mensajeDeError } from './errors.ts';
import type {
  Config,
  EnvVars,
  EnvironmentDefinition,
  EnvironmentName,
  LegacyConfig,
  LocalSites,
  Protocol,
} from './types.ts';

export { ROOT };

const CONFIG_PATH = path.join(ROOT, 'config.json');

// Entornos disponibles. Cada uno se configura en .env con su prefijo
// (LIVE_HOST, STAGE_HOST, ...). Los valores de aquí son solo el default,
// para que baste con poner usuario y contraseña en el .env.
export const ENVIRONMENTS: Record<EnvironmentName, EnvironmentDefinition> = {
  live: {
    label: 'live (production)',
    prefix: 'LIVE',
    defaults: {
      host: 'pdx-ftp-prd-001.ari.network',
      protocol: 'ftps',
      port: 21,
      remoteRoot: '/WebSites',
      // En live cada sitio tiene su propio dominio, asi que no hay plantilla
      // que valga: si se quiere proxy, se pone LIVE_PREVIEW_URL en el .env.
      previewUrl: '',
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
      // Sitio publicado del que el preview toma lo que no puede resolver
      previewUrl: 'https://{site}.clients.dealerspike.net',
      // Sitio que publica los endpoints del simulador (inventory-json.asp y
      // compania). No tiene que ser el mismo que se esta viendo: fedtraining1
      // los tiene y sirve de referencia para cualquier otro.
      endpointsUrl: 'https://fedtraining1.clients.dealerspike.net',
    },
  },
};

export const ENVIRONMENT_NAMES = Object.keys(ENVIRONMENTS) as EnvironmentName[];

// Entorno que se usa cuando el sitio no esta bajado y nadie dijo cual.
// Se trabaja en stage, asi que subir a produccion nunca pasa por descuido.
export const DEFAULT_ENVIRONMENT: EnvironmentName = 'stage';

const GENERAL_DEFAULTS = {
  localRoot: 'sites',
  // De donde sale el LESS compartido de la plataforma, y con que cuenta.
  // Solo la de live lo tiene: en stage /src no existe.
  platformEnv: 'live',
  platformRemote: '/src/less',
  devPort: 3000,
  buildCommand: '',
  ignore: ['node_modules', '.git', '.DS_Store', 'Thumbs.db'],
  rejectUnauthorized: true,
};

const PROTOCOLS: Protocol[] = ['ftps', 'ftp', 'sftp'];
const DEFAULT_PORT: Record<Protocol, number> = { ftps: 21, ftp: 21, sftp: 22 };

function esEntorno(name: string): name is EnvironmentName {
  return Object.prototype.hasOwnProperty.call(ENVIRONMENTS, name);
}

function esProtocolo(name: string): name is Protocol {
  return (PROTOCOLS as string[]).includes(name);
}

function pick(env: EnvVars, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return !['0', 'false', 'no', 'off'].includes(String(value).toLowerCase());
}

function readLegacyConfig(): LegacyConfig {
  if (!fs.existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as LegacyConfig;
  } catch (err) {
    throw new Error(`config.json is not valid JSON: ${mensajeDeError(err)}`);
  }
}

export function resolveEnvName(envArg: string | undefined): EnvironmentName {
  const name = String(envArg ?? '').toLowerCase();
  if (!name) {
    throw new Error(`Missing environment. Valid environments: ${ENVIRONMENT_NAMES.join(', ')}`);
  }
  if (!esEntorno(name)) {
    throw new Error(
      `Unknown environment: "${envArg}". Valid environments: ${ENVIRONMENT_NAMES.join(', ')}`,
    );
  }
  return name;
}

// Arma la configuración de un entorno: defaults < config.json (heredado) < .env
export function loadConfig(envName: string | undefined): Config {
  const name = resolveEnvName(envName);
  const { prefix, defaults, label } = ENVIRONMENTS[name];
  const env = loadEnv();
  const legacy = readLegacyConfig();

  const protocol = String(
    pick(env, `${prefix}_PROTOCOL`, 'SITESYNC_PROTOCOL') ??
      legacy.protocol ??
      defaults.protocol,
  ).toLowerCase();

  if (!esProtocolo(protocol)) {
    throw new Error(`Unsupported protocol: "${protocol}". Use ftps, ftp or sftp.`);
  }

  const cfg: Config = {
    ...GENERAL_DEFAULTS,
    ...legacy,
    envName: name,
    envLabel: label,
    protocol,
    host: pick(env, `${prefix}_HOST`) ?? legacy.host ?? defaults.host,
    port: Number(
      pick(env, `${prefix}_PORT`) ?? legacy.port ?? defaults.port ?? DEFAULT_PORT[protocol],
    ),
    username: pick(env, `${prefix}_USER`, 'SITESYNC_USER') ?? legacy.username ?? '',
    password: pick(env, `${prefix}_PASSWORD`, 'SITESYNC_PASSWORD') ?? legacy.password ?? '',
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
    previewUrl:
      pick(env, `${prefix}_PREVIEW_URL`, 'SITESYNC_PREVIEW_URL') ??
      legacy.previewUrl ??
      defaults.previewUrl ??
      '',
    endpointsUrl:
      pick(env, `${prefix}_ENDPOINTS_URL`, 'SITESYNC_ENDPOINTS_URL') ??
      legacy.endpointsUrl ??
      defaults.endpointsUrl ??
      '',
    platformEnv: String(
      pick(env, 'SITESYNC_PLATFORM_ENV') ?? legacy.platformEnv ?? GENERAL_DEFAULTS.platformEnv,
    ).toLowerCase(),
    platformRemote:
      pick(env, 'SITESYNC_PLATFORM_REMOTE') ??
      legacy.platformRemote ??
      GENERAL_DEFAULTS.platformRemote,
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

  const falta: string[] = [];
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

// --- Sitios locales --------------------------------------------------------
// La carpeta de sitios no depende del entorno, asi que se puede averiguar sin
// cargar la configuracion entera (que exige usuario y contrasena en el .env).
export function sitesRoot(): string {
  const env = loadEnv();
  const legacy = readLegacyConfig();
  const dir = pick(env, 'SITESYNC_LOCAL_ROOT') ?? legacy.localRoot ?? GENERAL_DEFAULTS.localRoot;
  return path.resolve(ROOT, dir);
}

// El LESS compartido no es de ningun sitio: vive al lado de sites/<entorno>.
// Asi nunca entra en un upload, que solo recorre la carpeta del sitio.
export function platformDir(): string {
  return path.join(sitesRoot(), '_platform', 'less');
}

export function validateSiteName(name: string | undefined): string {
  if (!name) throw new Error('Missing site name. Example: sitesync init fedtraining3');
  // Evita rutas raras como ../algo o a/b
  if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid site name: "${name}"`);
  return name;
}

// Cada sitio bajado vive en sites/<entorno>/<sitio>, asi que el entorno se
// deduce de donde esta ya la carpeta. Si esta en los dos, hay que decirlo.
export function environmentsHolding(site: string): EnvironmentName[] {
  const root = sitesRoot();
  return ENVIRONMENT_NAMES.filter((name) => {
    const dir = path.join(root, name, site);
    return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
  });
}

// El entorno por defecto, ya con el .env aplicado
export function defaultEnvName(): EnvironmentName {
  const env = loadEnv();
  const name = String(pick(env, 'SITESYNC_DEFAULT_ENV') ?? DEFAULT_ENVIRONMENT).toLowerCase();
  if (!esEntorno(name)) {
    throw new Error(
      `SITESYNC_DEFAULT_ENV="${name}" is not a valid environment: ${ENVIRONMENT_NAMES.join(', ')}`,
    );
  }
  return name;
}

// Un comando de ejemplo que no pierde el entorno: si el sitio esta en live,
// el consejo tiene que traer --live, o manda a la persona a stage.
export function hint(cfg: Config, verbo: string, site: string, extra = ''): string {
  const flag = cfg.envName === defaultEnvName() ? '' : ` --${cfg.envName}`;
  return `sitesync ${verbo} ${site}${flag}${extra}`;
}

export type EnvironmentFlags = Partial<Record<EnvironmentName, boolean>>;

export function resolveEnvFor(site: string, opts: EnvironmentFlags = {}): EnvironmentName {
  const pedidos = ENVIRONMENT_NAMES.filter((name) => opts[name]);
  if (pedidos.length > 1) {
    throw new Error(`Pick one environment, not both: ${pedidos.map((n) => '--' + n).join(' ')}`);
  }
  if (pedidos.length === 1) return pedidos[0] as EnvironmentName;

  const donde = environmentsHolding(site);
  if (donde.length === 1) return donde[0] as EnvironmentName;
  if (donde.length > 1) {
    throw new Error(
      `"${site}" is downloaded from both environments.\n` +
        `  Say which one: ${donde.map((n) => '--' + n).join(' or ')}`,
    );
  }

  return defaultEnvName();
}

// Que sitios hay bajados, por entorno
export function localSites(): LocalSites {
  const root = sitesRoot();
  const out = {} as LocalSites;
  for (const name of ENVIRONMENT_NAMES) {
    const dir = path.join(root, name);
    out[name] = fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort()
      : [];
  }
  return out;
}

// Cada entorno guarda el sitio en su propia carpeta: sites/<entorno>/<sitio>
export function siteDirFor(cfg: Config, folder: string): string {
  return path.join(cfg.localRoot, cfg.envName, folder);
}
