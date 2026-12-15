import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { classify } from '../src/sync.ts';
import { hashFile } from '../src/manifest.ts';
import type { Manifest, RemoteFile, RemoteIndex } from '../src/types.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

const temporales: string[] = [];
function sitio(): string {
  const dir = carpetaTemporal('sync');
  temporales.push(dir);
  return dir;
}
after(() => temporales.forEach(borrar));

const remoto = (p: string, size: number, modifiedAt: number | null = 1_700_000_000_000): RemoteFile => ({
  path: p,
  size,
  modifiedAt,
});

// Fija la fecha del archivo local, para poder comparar contra la del servidor.
function fechaLocal(file: string, ms: number): void {
  fs.utimesSync(file, new Date(ms), new Date(ms));
}

describe('classify: archivos que no estan en local', () => {
  it('los marca como nuevos', () => {
    const dir = sitio();
    const r = classify([remoto('index.asp', 10)], dir, {}, {});
    assert.deepEqual(r.nuevos.map((f) => f.path), ['index.asp']);
    assert.deepEqual(r.desactualizados, []);
  });

  it('no vuelve a ofrecer uno que el servidor bloquea y sigue igual', () => {
    const dir = sitio();
    const index: RemoteIndex = {
      'bloqueado.asp': { size: 10, modifiedAt: 1_700_000_000_000, skipped: true },
    };
    const r = classify([remoto('bloqueado.asp', 10)], dir, index, {});
    assert.deepEqual(r.nuevos, [], 'ya se sabe que no se puede bajar');
  });

  it('pero lo vuelve a ofrecer si cambio en el servidor', () => {
    const dir = sitio();
    const index: RemoteIndex = {
      'bloqueado.asp': { size: 10, modifiedAt: 1_700_000_000_000, skipped: true },
    };
    const r = classify([remoto('bloqueado.asp', 99)], dir, index, {});
    assert.deepEqual(r.nuevos.map((f) => f.path), ['bloqueado.asp']);
  });
});

describe('classify: comparando contra el indice de la ultima descarga', () => {
  it('nada que hacer cuando el servidor tiene lo mismo', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '1234567890');
    const index: RemoteIndex = { 'index.asp': { size: 10, modifiedAt: 1_700_000_000_000 } };

    const r = classify([remoto('index.asp', 10)], dir, index, {});
    assert.deepEqual(r.nuevos, []);
    assert.deepEqual(r.desactualizados, []);
  });

  it('desactualizado cuando cambio el tamano', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '1234567890');
    const index: RemoteIndex = { 'index.asp': { size: 10, modifiedAt: 1_700_000_000_000 } };

    const r = classify([remoto('index.asp', 20)], dir, index, {});
    assert.deepEqual(r.desactualizados.map((f) => f.path), ['index.asp']);
  });

  it('desactualizado cuando cambio la fecha', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '1234567890');
    const index: RemoteIndex = { 'index.asp': { size: 10, modifiedAt: 1_700_000_000_000 } };

    const r = classify([remoto('index.asp', 10, 1_800_000_000_000)], dir, index, {});
    assert.deepEqual(r.desactualizados.map((f) => f.path), ['index.asp']);
  });

  it('un servidor sin fechas (FTP viejo) no marca todo como cambiado', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '1234567890');
    const index: RemoteIndex = { 'index.asp': { size: 10, modifiedAt: null } };

    const r = classify([remoto('index.asp', 10, null)], dir, index, {});
    assert.deepEqual(r.desactualizados, []);
  });
});

describe('classify: sin indice previo, comparando contra el archivo local', () => {
  it('desactualizado cuando el tamano no coincide', () => {
    const dir = sitio();
    escribir(dir, 'index.asp', '1234567890');

    const r = classify([remoto('index.asp', 50)], dir, {}, {});
    assert.deepEqual(r.desactualizados.map((f) => f.path), ['index.asp']);
  });

  it('desactualizado cuando el servidor lo tiene mas nuevo', () => {
    const dir = sitio();
    const file = escribir(dir, 'index.asp', '1234567890');
    fechaLocal(file, 1_700_000_000_000);

    const r = classify([remoto('index.asp', 10, 1_700_000_600_000)], dir, {}, {});
    assert.deepEqual(r.desactualizados.map((f) => f.path), ['index.asp']);
  });

  it('aguanta unos segundos de diferencia, que es ruido de OneDrive y del FTP', () => {
    const dir = sitio();
    const file = escribir(dir, 'index.asp', '1234567890');
    fechaLocal(file, 1_700_000_000_000);

    const r = classify([remoto('index.asp', 10, 1_700_000_002_000)], dir, {}, {});
    assert.deepEqual(r.desactualizados, [], '2 s de diferencia no es un cambio');
  });
});

describe('classify: conflictos con lo editado en local', () => {
  it('avisa antes de pisar un archivo que editaste y no subiste', () => {
    const dir = sitio();
    const file = escribir(dir, 'index.asp', 'LO QUE EDITE');
    const manifest: Manifest = { 'index.asp': 'hash-de-cuando-se-bajo' };
    const index: RemoteIndex = { 'index.asp': { size: 1, modifiedAt: 1_700_000_000_000 } };

    const r = classify([remoto('index.asp', 999)], dir, index, manifest);
    assert.deepEqual(r.enConflicto.map((f) => f.path), ['index.asp']);
    assert.deepEqual(
      r.desactualizados.map((f) => f.path),
      ['index.asp'],
      'sigue en la lista de lo que se bajaria',
    );
    assert.ok(fs.existsSync(file), 'classify no toca el disco');
  });

  it('no hay conflicto si el archivo local es el mismo que se bajo', () => {
    const dir = sitio();
    const file = escribir(dir, 'index.asp', 'SIN TOCAR');
    const manifest: Manifest = { 'index.asp': hashFile(file) };
    const index: RemoteIndex = { 'index.asp': { size: 1, modifiedAt: 1_700_000_000_000 } };

    const r = classify([remoto('index.asp', 999)], dir, index, manifest);
    assert.deepEqual(r.enConflicto, []);
    assert.equal(r.desactualizados.length, 1);
  });

  it('no hay conflicto en un archivo que nunca estuvo en el manifiesto', () => {
    const dir = sitio();
    escribir(dir, 'suelto.asp', 'x');
    const index: RemoteIndex = { 'suelto.asp': { size: 1, modifiedAt: 1_700_000_000_000 } };

    const r = classify([remoto('suelto.asp', 999)], dir, index, {});
    assert.deepEqual(r.enConflicto, []);
  });
});

describe('classify: rutas', () => {
  it('traduce las rutas remotas con / a carpetas locales', () => {
    const dir = sitio();
    escribir(dir, 'includes/cabecera.inc', '12345');
    const index: RemoteIndex = {
      'includes/cabecera.inc': { size: 5, modifiedAt: 1_700_000_000_000 },
    };

    const r = classify([remoto('includes/cabecera.inc', 5)], dir, index, {});
    assert.deepEqual(r.nuevos, [], 'tiene que encontrar el archivo en la subcarpeta');
    assert.ok(fs.existsSync(path.join(dir, 'includes', 'cabecera.inc')));
  });
});
