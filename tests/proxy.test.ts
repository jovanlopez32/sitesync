import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { upstreamFor } from '../src/proxy.ts';
import type { Config } from '../src/types.ts';

const cfg = (previewUrl: string): Config => ({ previewUrl }) as Config;

describe('upstreamFor', () => {
  it('pone el nombre del sitio en la plantilla de stage', () => {
    assert.equal(
      upstreamFor(cfg('https://{site}.clients.dealerspike.net'), 'fedtraining4'),
      'https://fedtraining4.clients.dealerspike.net',
    );
  });

  it('reemplaza la plantilla todas las veces que aparezca', () => {
    assert.equal(upstreamFor(cfg('https://{site}.test/{site}'), 'abc'), 'https://abc.test/abc');
  });

  it('quita la barra final, para no armar rutas con //', () => {
    assert.equal(upstreamFor(cfg('https://a.test///'), 'x'), 'https://a.test');
  });

  it('sin previewUrl no hay proxy: devuelve vacio', () => {
    assert.equal(upstreamFor(cfg(''), 'fedtraining4'), '');
  });
});
