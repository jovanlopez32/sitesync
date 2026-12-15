import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork, type ChildProcess } from 'node:child_process';
import { platformDir } from './config.ts';
import { PREVIEW_CSS_NAME } from './manifest.ts';
import { mensajeDeError } from './errors.ts';
import type { CompileJob, CompileResult, CompilerMessage } from './types.ts';

// Lo que el navegador pide es el CSS compilado, no el LESS. Si nadie lo
// regenera, guardar un .less no cambia nada en pantalla: por eso el hot reload
// no agarraba los estilos.
//
// El compilado NO se escribe en styles/styles.css. Ese lo regenera la propia
// plataforma en el servidor: se vio que, cuatro minutos despues de que llega un
// .less, styles.css aparece reconstruido por ellos (con BOM y otro tamano). Lo
// que compilamos aqui es solo para que el navegador vea tus cambios al momento,
// asi que vive en un archivo interno que ni se sube ni cuenta como cambio.
const ENTRADA = path.join('less', 'custom.less');
export const CSS_SERVIDO = '/styles/styles.css';
// Esto es una ruta de archivo, no un import: tsc no la reescribe, asi que la
// extension se decide aqui. Corriendo desde src/ el hermano es .ts; desde
// dist/, .js. Node quita los tipos del hijo igual que los del padre.
const EXT = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
const COMPILADOR = fileURLToPath(new URL(`./less-compile${EXT}`, import.meta.url));

export function entradaLess(siteDir: string): string {
  return path.join(siteDir, ENTRADA);
}

export function tieneLess(siteDir: string): boolean {
  return fs.existsSync(entradaLess(siteDir));
}

export function archivoPreview(siteDir: string): string {
  return path.join(siteDir, PREVIEW_CSS_NAME);
}

// Compila y devuelve que paso. No lanza: un error de LESS no debe tumbar el
// servidor, solo dejar el CSS anterior en pie mientras lo arreglas.
//
// El proceso se arranca justo cuando hay trabajo y se usa de inmediato. Dejarlo
// esperando sale carisimo en esta maquina: un proceso que estuvo quieto medio
// minuto tarda 58 s en compilar lo que uno recien arrancado hace en 1.5 s
// (Windows le quita la memoria al que no hace nada, y volver a pedirla con el
// antivirus de por medio cuesta mas que arrancar de cero).

// Por el canal IPC no viajan solo nuestros mensajes: con node --watch, Node
// le hace reportar al hijo cada modulo que importa, como {"watch:import":[...]}.
// Sin este filtro esos mensajes caian en la rama de error y el compilado bueno
// se descartaba ("LESS failed: undefined").
export function esMensajeDelCompilador(msg: unknown): msg is CompilerMessage {
  if (typeof msg !== 'object' || msg === null) return false;
  return 'listo' in msg || 'ok' in msg;
}

// Los compiladores vivos, para poder tumbarlos cuando el servidor se cierra.
const vivos = new Set<ChildProcess>();

export function matarCompiladores(): void {
  for (const hijo of vivos) {
    try {
      hijo.kill();
    } catch {}
  }
  vivos.clear();
}

export function compilarLess(siteDir: string): Promise<CompileResult> {
  const empezo = Date.now();
  const trabajo: CompileJob = {
    entrada: entradaLess(siteDir),
    destino: archivoPreview(siteDir),
    // custom.less importa "platform/..." y "themes/...": lo primero sale de la
    // carpeta compartida, lo segundo de la del sitio.
    rutas: [path.join(siteDir, 'less'), platformDir()],
    compress: true,
  };

  return new Promise<CompileResult>((resolve) => {
    const hijo = fork(COMPILADOR, [], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      execArgv: [],
    });

    vivos.add(hijo);
    hijo.on('exit', () => vivos.delete(hijo));

    let salidaDeError = '';
    hijo.stderr?.on('data', (d: Buffer) => {
      salidaDeError += d.toString();
    });

    let contestado = false;
    const responder = (r: CompileResult): void => {
      if (contestado) return;
      contestado = true;
      resolve({ total: Date.now() - empezo, ...r });
    };

    const falla = (texto: string): CompileResult => ({
      ok: false,
      error: salidaDeError.split('\n').find((l) => l.trim()) ?? texto,
      donde: '',
      ms: Date.now() - empezo,
    });

    hijo.on('message', (raw) => {
      if (!esMensajeDelCompilador(raw)) return;
      const msg = raw;
      // El primer mensaje es solo "ya cargue less, mandame trabajo".
      if ('listo' in msg) {
        hijo.send(trabajo);
        return;
      }
      if (msg.ok) {
        responder(msg);
        return;
      }
      // less.js trae filename y line cuando el error es del propio LESS
      const donde = msg.filename
        ? `${path.relative(siteDir, msg.filename)}:${msg.line ?? '?'}`
        : '';
      responder({ ok: false, error: msg.error, donde, ms: msg.ms });
    });
    hijo.on('error', (err) =>
      responder({ ok: false, error: mensajeDeError(err), donde: '', ms: Date.now() - empezo }),
    );
    hijo.on('exit', () => responder(falla('the compiler stopped without saying anything')));
  });
}
