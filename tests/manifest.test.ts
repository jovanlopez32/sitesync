import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  INTERNAL_FILES,
  MANIFEST_NAME,
  PREVIEW_CSS_NAME,
  REMOTE_INDEX_NAME,
  buildHashes,
  hashFile,
  readManifest,
  readRemoteIndex,
  writeManifest,
  writeRemoteIndex,
} from '../src/manifest.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

const temporales: string[] = [];
function sitio(): string {
  const dir = carpetaTemporal('manifest');
  temporales.push(dir);
  return dir;
}
after(() => temporales.forEach(borrar));

describe('hashFile', () => {
  it('da el mismo hash al mismo contenido y otro a otro', () => {
    const dir = sitio();
    const a = escribir(dir, 'a.txt', 'hola');
    const b = escribir(dir, 'b.txt', 'hola');
    const c = escribir(dir, 'c.txt', 'hola!');
    assert.equal(hashFile(a), hashFile(b));
    assert.notEqual(hashFile(a), hashFile(c));
  });
});

describe('buildHashes', () => {
  it('recorre subcarpetas y devuelve las rutas con / aunque Windows use \\', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '<html>');
    escribir(dir, 'less/custom.less', '.a{}');
    escribir(dir, 'images/logo/uno.png', 'x');

    const hashes = buildHashes(dir, []);
    assert.deepEqual(Object.keys(hashes).sort(), [
      'images/logo/uno.png',
      'index.asp',
      'less/custom.less',
    ]);
    for (const rel of Object.keys(hashes)) {
      assert.ok(!rel.includes('\\'), `la ruta no debe traer backslash: ${rel}`);
    }
  });

  it('salta los archivos internos, que nunca se suben', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '<html>');
    for (const interno of INTERNAL_FILES) escribir(dir, interno, 'x');

    const hashes = buildHashes(dir, []);
    assert.deepEqual(Object.keys(hashes), ['index.asp']);
  });

  it('salta lo que diga ignore, a cualquier profundidad', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '<html>');
    escribir(dir, 'node_modules/paquete/x.js', 'x');
    escribir(dir, 'sub/.git/config', 'x');

    const hashes = buildHashes(dir, ['node_modules', '.git']);
    assert.deepEqual(Object.keys(hashes), ['index.asp']);
  });

  it('el hash cambia cuando el archivo cambia', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', 'uno');
    const antes = buildHashes(dir, [])['index.asp'];
    escribir(dir, 'index.asp', 'dos');
    assert.notEqual(buildHashes(dir, [])['index.asp'], antes);
  });
});

describe('manifiesto e indice remoto', () => {
  it('se guardan y se leen igual', () => {
    const dir = sitio();
    writeManifest(dir, { 'index.asp': 'abc123' });
    assert.deepEqual(readManifest(dir), { 'index.asp': 'abc123' });

    writeRemoteIndex(dir, { 'index.asp': { size: 10, modifiedAt: 1700000000000 } });
    assert.deepEqual(readRemoteIndex(dir), {
      'index.asp': { size: 10, modifiedAt: 1700000000000 },
    });
  });

  it('se guardan en el nombre esperado y legibles a mano', () => {
    const dir = sitio();
    writeManifest(dir, { a: 'b' });
    const crudo = fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8');
    assert.match(crudo, /\n/, 'el JSON va indentado, para poder revisarlo');
    assert.ok(INTERNAL_FILES.includes(MANIFEST_NAME));
    assert.ok(INTERNAL_FILES.includes(REMOTE_INDEX_NAME));
    assert.ok(INTERNAL_FILES.includes(PREVIEW_CSS_NAME));
  });

  it('un manifiesto que no existe se lee como vacio, no explota', () => {
    const dir = sitio();
    assert.deepEqual(readManifest(dir), {});
    assert.deepEqual(readRemoteIndex(dir), {});
  });

  it('un manifiesto corrupto se trata como vacio: se vuelve a bajar, no se pierde el comando', () => {
    const dir = sitio();
    escribir(dir, MANIFEST_NAME, '{roto');
    assert.deepEqual(readManifest(dir), {});
  });
});
