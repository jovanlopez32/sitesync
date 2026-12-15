import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EnvVars } from './types.ts';

// Carpeta raíz de la herramienta (la que contiene .env)
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT, '.env');

// Lector mínimo de .env (sin dependencias). Acepta:
//   CLAVE=valor
//   CLAVE="valor con espacios"
//   # comentarios y líneas vacías
function parseEnv(text: string): EnvVars {
  const out: EnvVars = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;

    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();

    // Quita comillas envolventes si las hay
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      value = value.slice(1, -1);
    }

    if (key) out[key] = value;
  }
  return out;
}

let cache: EnvVars | null = null;

// Devuelve las variables del .env. Las variables ya presentes en el entorno
// del sistema ganan, para poder sobrescribir algo puntualmente desde la terminal.
export function loadEnv(): EnvVars {
  if (cache) return cache;

  const fromFile = fs.existsSync(ENV_PATH)
    ? parseEnv(fs.readFileSync(ENV_PATH, 'utf8'))
    : {};

  cache = { ...fromFile, ...process.env };
  return cache;
}

export function envFileExists(): boolean {
  return fs.existsSync(ENV_PATH);
}

export { ENV_PATH };
