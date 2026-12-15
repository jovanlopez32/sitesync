// El compilador de LESS, en un proceso aparte que atiende un solo trabajo y se
// muere.
//
// Compilar estos sitios arma un arbol de ~300 MB en memoria. Si eso se hace una
// y otra vez dentro del mismo proceso, la memoria se acumula: la primera tarda
// 1.3 s y la cuarta tarda 20 s, porque el recolector de basura se pone a
// trabajar en medio (y esta maquina ya anda comprimiendo memoria). Con un
// proceso por compilacion, el sistema la recupera entera al salir, asi que la
// numero veinte tarda lo mismo que la primera. De paso, el servidor no se queda
// tieso mientras compila.
//
// Arranca, carga less, avisa 'listo' y espera el trabajo. dev deja uno
// esperando desde antes, asi que el arranque (medio segundo) no se nota.
import fs from 'node:fs';
import path from 'node:path';
import less from 'less';
import type { CompileJob } from './types.ts';

// El error que lanza less.render trae donde fue, si fue cosa del propio LESS.
interface LessError {
  message?: string;
  filename?: string;
  line?: number | null;
}

// Si nadie manda trabajo, no se queda vivo para siempre.
const rendirse = setTimeout(() => process.exit(0), 30 * 60 * 1000);
rendirse.unref?.();

process.on('message', async (raw) => {
  const trabajo = raw as CompileJob;
  const empezo = Date.now();
  try {
    const salida = await less.render(fs.readFileSync(trabajo.entrada, 'utf8'), {
      filename: trabajo.entrada,
      paths: trabajo.rutas,
      compress: trabajo.compress,
      javascriptEnabled: false,
      // La plataforma divide con '/' fuera de parentesis (estilo Less 3), asi
      // que 'always' es el unico modo con el que su codigo compila.
      math: 'always',
    });

    fs.mkdirSync(path.dirname(trabajo.destino), { recursive: true });
    fs.writeFileSync(trabajo.destino, salida.css);

    process.send?.({
      ok: true,
      bytes: Buffer.byteLength(salida.css),
      imports: salida.imports.length,
      ms: Date.now() - empezo,
    });
  } catch (err) {
    const e = (err ?? {}) as LessError;
    process.send?.({
      ok: false,
      error: e.message ?? String(err),
      filename: e.filename ?? '',
      line: e.line ?? null,
      ms: Date.now() - empezo,
    });
  }
  process.exit(0);
});

process.send?.({ listo: true });
