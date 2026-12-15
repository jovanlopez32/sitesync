// Tipos compartidos por toda la herramienta. Viven aparte para que cualquier
// modulo pueda hablar de una configuracion o de un archivo remoto sin tener que
// importar el modulo que los produce.

// --- Entornos y configuracion ----------------------------------------------

export type EnvironmentName = 'live' | 'stage';

export type Protocol = 'ftps' | 'ftp' | 'sftp';

export interface EnvironmentDefaults {
  host: string;
  protocol: Protocol;
  port: number;
  remoteRoot: string;
  previewUrl: string;
  endpointsUrl?: string;
}

export interface EnvironmentDefinition {
  label: string;
  prefix: string;
  defaults: EnvironmentDefaults;
}

export interface Config {
  envName: EnvironmentName;
  envLabel: string;
  protocol: Protocol;
  host: string;
  port: number;
  username: string;
  password: string;
  privateKeyPath: string;
  remoteRoot: string;
  localRoot: string;
  devPort: number;
  buildCommand: string;
  previewUrl: string;
  endpointsUrl: string;
  platformEnv: string;
  platformRemote: string;
  caFile: string;
  rejectUnauthorized: boolean;
  ignore: string[];
}

// config.json es heredado: cualquier campo puede faltar.
export type LegacyConfig = Partial<Config>;

// Las variables del .env mezcladas con las del sistema.
export type EnvVars = Record<string, string | undefined>;

// Que sitios hay bajados, por entorno.
export type LocalSites = Record<EnvironmentName, string[]>;

// --- Transferencia (FTP/FTPS/SFTP) -----------------------------------------

// Lo que devuelve exists(): 'd' carpeta, '-' archivo, 'l' enlace, false nada.
export type RemoteKind = 'd' | '-' | 'l' | false;

export interface RemoteEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
  size: number;
  modifiedAt: number | null;
}

// Un archivo remoto con su ruta relativa a la carpeta que se recorrio.
export interface RemoteFile {
  path: string;
  size: number;
  modifiedAt: number | null;
}

// Interfaz comun de los adaptadores de FTP/FTPS y SFTP.
export interface TransferClient {
  protocol: Protocol;
  exists(remotePath: string): Promise<RemoteKind>;
  list(dir: string): Promise<RemoteEntry[]>;
  download(remotePath: string, localPath: string): Promise<void>;
  upload(localPath: string, remotePath: string): Promise<void>;
  ensureDir(dir: string): Promise<void>;
  end(): Promise<void>;
}

// Un archivo que el servidor se nego a servir, con el motivo.
export interface BlockedFile {
  path: string;
  message: string;
}

// --- Manifiesto e indice remoto --------------------------------------------

// Ruta relativa -> hash del archivo tal como quedo en el servidor.
export type Manifest = Record<string, string>;

export interface RemoteIndexEntry {
  size: number;
  modifiedAt: number | null;
  // El servidor no deja bajarlo: se marca para no ofrecerlo en cada init.
  skipped?: boolean;
}

export type RemoteIndex = Record<string, RemoteIndexEntry>;

// --- Compilacion de LESS ---------------------------------------------------

// El trabajo que dev manda al proceso compilador.
export interface CompileJob {
  entrada: string;
  destino: string;
  rutas: string[];
  compress: boolean;
}

export interface CompileOk {
  ok: true;
  bytes: number;
  imports: number;
  ms: number;
}

export interface CompileFail {
  ok: false;
  error: string;
  // Archivo:linea cuando el error es del propio LESS.
  donde: string;
  ms: number;
}

// Lo que el compilador contesta por IPC. El primer mensaje es solo
// "ya cargue less, mandame trabajo".
export type CompilerMessage =
  | { listo: true }
  | CompileOk
  | (Omit<CompileFail, 'donde'> & { filename: string; line: number | null });

// Lo que compilarLess() devuelve, con el tiempo total incluido.
export type CompileResult = (CompileOk | CompileFail) & { total?: number };

// --- Armado de paginas -----------------------------------------------------

// Que se pudo resolver y que falto al armar una pagina.
export interface PageReport {
  resueltos: string[];
  faltantes: string[];
  snippets: string[];
  snippetsFallidos: string[];
  featured: number;
  featuredError: string;
  slideshow: number;
  slideshowError: string;
}

// Trae el cuerpo de un endpoint del simulador, o null si no contesto.
export type FetchEndpoint = (ruta: string) => Promise<string | null>;

export interface EndpointOptions {
  fetchEndpoint?: FetchEndpoint;
  // Sitio que publica los endpoints.
  origen?: string;
  // Sitio publicado del que sale todo lo demas.
  origenSitio?: string;
}

// Una unidad del inventario destacado, tal como la manda inventory-json.asp.
export interface FeaturedUnit {
  id?: string | number;
  url?: string;
  image?: string;
  price?: number | string;
  priceText?: string;
  msrp?: string | number;
  isTrimImage?: boolean | string;
  condition?: string;
  year?: string | number;
  make?: string;
  model?: string;
  type?: string;
  class?: string;
  notes?: string;
  mileage?: string | number;
}

export interface InventoryResponse {
  ok?: boolean;
  units?: FeaturedUnit[];
  error?: string;
}

// --- Mensajes del canal de recarga en vivo ---------------------------------

export interface DevMessage {
  type: 'building' | 'css' | 'media' | 'error' | 'html' | 'reload';
  file?: string;
  message?: string;
}
