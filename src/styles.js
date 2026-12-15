import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { platformDir } from './config.js';

// Lo que el navegador pide es el CSS compilado, no el LESS. Si nadie lo
// regenera, guardar un .less no cambia nada en pantalla: por eso el hot reload
// no agarraba los estilos.
//
// El compilado es un archivo normal del sitio: se escribe en styles/styles.css,
// que es el que sirve el servidor, asi que lo que armas en local es lo que sube.
const ENTRADA = path.join('less', 'custom.less');
const SALIDA = path.join('styles', 'styles.css');
const COMPILADOR = fileURLToPath(new URL('./less-compile.js', import.meta.url));

export const CSS_GENERADO = SALIDA.split(path.sep).join('/');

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
//
// El proceso se arranca justo cuando hay trabajo y se usa de inmediato. Dejarlo
// esperando sale carisimo en esta maquina: un proceso que estuvo quieto medio
// minuto tarda 58 s en compilar lo que uno recien arrancado hace en 1.5 s
// (Windows le quita la memoria al que no hace nada, y volver a pedirla con el
// antivirus de por medio cuesta mas que arrancar de cero).
export function compilarLess(siteDir) {
  const empezo = Date.now();
  const trabajo = {
    entrada: entradaLess(siteDir),
    destino: archivoCss(siteDir),
    // custom.less importa "platform/..." y "themes/...": lo primero sale de la
    // carpeta compartida, lo segundo de la del sitio.
    rutas: [path.join(siteDir, 'less'), platformDir()],
    compress: true,
  };

  return new Promise((resolve) => {
    const hijo = fork(COMPILADOR, [], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      execArgv: [],
    });

    let salidaDeError = '';
    hijo.stderr?.on('data', (d) => {
      salidaDeError += d.toString();
    });

    let contestado = false;
    const responder = (r) => {
      if (contestado) return;
      contestado = true;
      resolve({ archivo: CSS_GENERADO, total: Date.now() - empezo, ...r });
    };

    const falla = (texto) => ({
      ok: false,
      error: salidaDeError.split('\n').find((l) => l.trim()) ?? texto,
      donde: '',
      ms: Date.now() - empezo,
    });

    hijo.on('message', (msg) => {
      // El primer mensaje es solo "ya cargue less, mandame trabajo".
      if (msg.listo) return hijo.send(trabajo);
      if (msg.ok) return responder(msg);
      // less.js trae filename y line cuando el error es del propio LESS
      const donde = msg.filename
        ? `${path.relative(siteDir, msg.filename)}:${msg.line ?? '?'}`
        : '';
      responder({ ok: false, error: msg.error, donde, ms: msg.ms });
    });
    hijo.on('error', (err) => responder({ ok: false, error: err.message, donde: '', ms: Date.now() - empezo }));
    hijo.on('exit', () => responder(falla('the compiler stopped without saying anything')));
  });
}
