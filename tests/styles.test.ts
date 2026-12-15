import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  CSS_SERVIDO,
  esMensajeDelCompilador,
  archivoPreview,
  compilarLess,
  entradaLess,
  matarCompiladores,
  tieneLess,
} from '../src/styles.ts';
import { PREVIEW_CSS_NAME } from '../src/manifest.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

const temporales: string[] = [];
function sitio(): string {
  const dir = carpetaTemporal('styles');
  temporales.push(dir);
  return dir;
}
after(() => {
  matarCompiladores();
  temporales.forEach(borrar);
});

describe('donde busca y donde escribe', () => {
  it('la entrada es less/custom.less', () => {
    const dir = sitio();
    assert.equal(entradaLess(dir), path.join(dir, 'less', 'custom.less'));
  });

  it('tieneLess distingue un sitio con LESS de uno sin el', () => {
    const dir = sitio();
    assert.equal(tieneLess(dir), false);
    escribir(dir, 'less/custom.less', '.a{}');
    assert.equal(tieneLess(dir), true);
  });

  it('el compilado va a un archivo interno, no a styles/styles.css', () => {
    const dir = sitio();
    assert.equal(archivoPreview(dir), path.join(dir, PREVIEW_CSS_NAME));
    assert.equal(CSS_SERVIDO, '/styles/styles.css', 'eso es lo que pide el navegador');
    assert.notEqual(path.basename(archivoPreview(dir)), 'styles.css');
  });
});

describe('mensajes que llegan por el canal IPC', () => {
  it('reconoce los del compilador', () => {
    assert.equal(esMensajeDelCompilador({ listo: true }), true);
    assert.equal(esMensajeDelCompilador({ ok: true, bytes: 1, imports: 0, ms: 1 }), true);
    assert.equal(esMensajeDelCompilador({ ok: false, error: 'x', filename: '', line: null, ms: 1 }), true);
  });

  it('ignora los de node --watch, que viajan por el mismo canal', () => {
    // Tal cual los manda Node: sin esto caian en la rama de error y el
    // compilado bueno se perdia ("LESS failed: undefined").
    assert.equal(esMensajeDelCompilador({ 'watch:import': ['file:///x/less-compile.ts'] }), false);
    assert.equal(esMensajeDelCompilador({ 'watch:import': ['node:fs'] }), false);
  });

  it('ignora cualquier otra cosa sin romperse', () => {
    for (const basura of [null, undefined, 'texto', 42, [], {}]) {
      assert.equal(esMensajeDelCompilador(basura), false, `deberia ignorar: ${JSON.stringify(basura)}`);
    }
  });
});

describe('compilarLess', () => {
  it('compila y escribe el CSS del preview', async () => {
    const dir = sitio();
    escribir(dir, 'less/custom.less', '@color: #336699;\n.boton { color: @color; }');

    const r = await compilarLess(dir);
    assert.equal(r.ok, true, `deberia compilar: ${!r.ok ? r.error : ''}`);
    if (!r.ok) return;

    assert.ok(r.bytes > 0);
    assert.equal(typeof r.ms, 'number');
    assert.equal(typeof r.total, 'number');

    const css = fs.readFileSync(archivoPreview(dir), 'utf8');
    assert.match(css, /\.boton/);
    assert.match(css, /#336699/, 'la variable se resolvio');
  });

  it('no escribe en styles/styles.css: eso lo reconstruye el servidor', async () => {
    const dir = sitio();
    escribir(dir, 'less/custom.less', '.a { color: red; }');
    escribir(dir, 'styles/styles.css', 'EL DEL SERVIDOR');

    await compilarLess(dir);
    assert.equal(fs.readFileSync(path.join(dir, 'styles', 'styles.css'), 'utf8'), 'EL DEL SERVIDOR');
  });

  it('resuelve los @import desde la carpeta less del sitio', async () => {
    const dir = sitio();
    escribir(dir, 'less/parcial.less', '.desde-el-parcial { margin: 0; }');
    escribir(dir, 'less/custom.less', '@import "parcial";\n.propia { padding: 0; }');

    const r = await compilarLess(dir);
    assert.equal(r.ok, true, `deberia compilar: ${!r.ok ? r.error : ''}`);
    if (!r.ok) return;

    assert.equal(r.imports, 1);
    assert.match(fs.readFileSync(archivoPreview(dir), 'utf8'), /desde-el-parcial/);
  });

  it("compila con math: 'always', como lo necesita el LESS de la plataforma", async () => {
    const dir = sitio();
    // Less 4 por defecto no divide fuera de parentesis; la plataforma lo hace.
    escribir(dir, 'less/custom.less', '.a { width: 100px / 2; }');

    const r = await compilarLess(dir);
    assert.equal(r.ok, true, `deberia compilar: ${!r.ok ? r.error : ''}`);
    assert.match(fs.readFileSync(archivoPreview(dir), 'utf8'), /50px/);
  });

  it('comprime la salida, como el CSS que sirve la plataforma', async () => {
    const dir = sitio();
    escribir(dir, 'less/custom.less', '.a {\n  color: red;\n}\n.b {\n  color: blue;\n}');

    await compilarLess(dir);
    const css = fs.readFileSync(archivoPreview(dir), 'utf8');
    assert.doesNotMatch(css, /\n\s+color/, 'va minificado');
  });

  it('un error de LESS no lanza: lo devuelve con archivo y linea', async () => {
    const dir = sitio();
    escribir(dir, 'less/custom.less', '.a {\n  color: @no-existe;\n}');

    const r = await compilarLess(dir);
    assert.equal(r.ok, false);
    if (r.ok) return;

    assert.match(r.error, /no-existe/);
    assert.match(r.donde, /custom\.less:2/, 'dice donde esta el error');
  });

  it('sigue sin lanzar cuando el archivo de entrada no existe', async () => {
    const dir = sitio();
    const r = await compilarLess(dir);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.error.length > 0, 'trae algun motivo');
  });

  it('cada compilacion deja el CSS nuevo, no el de antes', async () => {
    const dir = sitio();
    escribir(dir, 'less/custom.less', '.uno { color: red; }');
    await compilarLess(dir);
    assert.match(fs.readFileSync(archivoPreview(dir), 'utf8'), /\.uno/);

    escribir(dir, 'less/custom.less', '.dos { color: blue; }');
    await compilarLess(dir);
    const css = fs.readFileSync(archivoPreview(dir), 'utf8');
    assert.match(css, /\.dos/);
    assert.doesNotMatch(css, /\.uno/);
  });

  it('aguanta varias compilaciones a la vez sin mezclarlas', async () => {
    const dirs = [sitio(), sitio(), sitio()];
    dirs.forEach((dir, i) => escribir(dir, 'less/custom.less', `.sitio-${i} { color: red; }`));

    const rs = await Promise.all(dirs.map((dir) => compilarLess(dir)));
    rs.forEach((r, i) => {
      assert.equal(r.ok, true, `el sitio ${i} deberia compilar`);
      assert.match(fs.readFileSync(archivoPreview(dirs[i]!), 'utf8'), new RegExp(`sitio-${i}`));
    });
  });
});
