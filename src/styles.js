import fs from 'node:fs';
import path from 'node:path';
import less from 'less';
import { platformDir } from './config.js';

// Lo que el navegador pide es el CSS compilado, no el LESS. Si nadie lo
// regenera, guardar un .less no cambia nada en pantalla: por eso el hot reload
// no agarraba los estilos.
//
// El compilado es un archivo normal del sitio: se escribe en styles/styles.css,
// que es el que sirve el servidor, asi que lo que armas en local es lo que sube.
const ENTRADA = path.join('less', 'custom.less');
const SALIDA = path.join('styles', 'styles.css');

export function entradaLess(siteDir) {
  return path.join(siteDir, ENTRADA);
}

export function tieneLess(siteDir) {
  return fs.existsSync(entradaLess(siteDir));
}

export function archivoCss(siteDir) {
  return path.join(siteDir, SALIDA);
}

// Compila y devuelve que paso. No lanza: un error de LESS no debe tumbar el
// servidor, solo dejar el CSS anterior en pie mientras lo arreglas.
export async function compilarLess(siteDir) {
  const entrada = entradaLess(siteDir);
  const empezo = Date.now();

  try {
    const salida = await less.render(fs.readFileSync(entrada, 'utf8'), {
      filename: entrada,
      // custom.less importa "platform/..." y "themes/...": lo primero sale de
      // la carpeta compartida, lo segundo de la del sitio.
      paths: [path.join(siteDir, 'less'), platformDir()],
      compress: true,
      javascriptEnabled: false,
      // La plataforma divide con '/' fuera de parentesis (estilo Less 3), asi que
      // 'always' es el unico modo con el que su codigo compila.
      math: 'always',
    });

    const destino = archivoCss(siteDir);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, salida.css);
    return {
      ok: true,
      bytes: Buffer.byteLength(salida.css),
      archivo: SALIDA.split(path.sep).join('/'),
      imports: salida.imports.length,
      ms: Date.now() - empezo,
    };
  } catch (err) {
    // less.js trae filename y line cuando el error es del propio LESS
    const donde = err.filename
      ? `${path.relative(siteDir, err.filename)}:${err.line ?? '?'}`
      : '';
    return { ok: false, error: err.message, donde, ms: Date.now() - empezo };
  }
}
