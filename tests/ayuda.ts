import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Cada prueba que toca el disco trabaja en su propia carpeta temporal, para que
// no se pisen entre ellas ni dependan del orden.
export function carpetaTemporal(nombre: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sitesync-${nombre}-`));
}

export function borrar(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

// Escribe un archivo creando las carpetas que hagan falta.
export function escribir(base: string, rel: string, contenido: string): string {
  const file = path.join(base, rel.split('/').join(path.sep));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contenido);
  return file;
}
