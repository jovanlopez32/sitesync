import './entorno-de-prueba.ts';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startDev, type DevServer } from '../src/dev.ts';
import { MANIFEST_NAME } from '../src/manifest.ts';
import type { Config } from '../src/types.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

// El "sitio publicado" de mentira: lo que el preview no puede resolver se le
// pide a este, igual que al servidor real.
let arriba: http.Server;
let urlArriba: string;
const pedidos: Array<{ url: string; headers: http.IncomingHttpHeaders }> = [];

let raiz: string;
let server: DevServer;

const cfg = (localRoot: string): Config =>
  ({
    envName: 'stage',
    envLabel: 'stage (testing)',
    localRoot,
    ignore: [],
    devPort: 0,
    endpointsUrl: '',
    previewUrl: '',
  }) as unknown as Config;

before(async () => {
  arriba = http.createServer((req, res) => {
    pedidos.push({ url: req.url ?? '', headers: req.headers });

    if (req.url === '/faltante.gif') {
      res.writeHead(200, {
        'content-type': 'image/gif',
        'set-cookie': 'sesion=secreta; HttpOnly',
        'strict-transport-security': 'max-age=31536000',
        'x-propia': 'si',
      });
      res.end('GIF-DEL-SERVIDOR');
      return;
    }
    if (req.url?.startsWith('/inventory-json.asp')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true,"units":[]}');
      return;
    }
    if (req.url === '/prohibido.html') {
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('prohibido alla');
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('no esta alla');
  });

  await new Promise<void>((listo) => arriba.listen(0, '127.0.0.1', listo));
  const dir = arriba.address();
  urlArriba = `http://127.0.0.1:${typeof dir === 'object' && dir ? dir.port : 0}`;

  raiz = carpetaTemporal('proxy');
  const siteDir = path.join(raiz, 'stage', 'sitio');
  escribir(siteDir, 'index.asp', '<body>PORTADA LOCAL</body>');
  escribir(siteDir, 'inventory-json.asp', '<% esto es codigo de servidor %>');
  escribir(siteDir, MANIFEST_NAME, '{}');

  server = await startDev(cfg(raiz), 'sitio', {
    open: false,
    port: 0,
    upstream: urlArriba,
  });
});

after(async () => {
  await server?.close();
  await new Promise<void>((listo) => arriba.close(() => listo()));
  borrar(raiz);
});

const url = (ruta: string) => `${server.url}${ruta}`;

describe('lo que no esta en local se le pide al sitio publicado', () => {
  it('pasa el cuerpo y el status tal cual', async () => {
    const res = await fetch(url('/faltante.gif'));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'GIF-DEL-SERVIDOR');
    assert.equal(res.headers.get('content-type'), 'image/gif');
  });

  it('pasa tambien los errores del otro lado', async () => {
    assert.equal((await fetch(url('/prohibido.html'))).status, 403);
    assert.equal((await fetch(url('/tampoco-esta.html'))).status, 404);
  });

  it('no arrastra cookies ni HSTS a la sesion local', async () => {
    const res = await fetch(url('/faltante.gif'));
    assert.equal(res.headers.get('set-cookie'), null, 'la cookie del servidor no se propaga');
    assert.equal(res.headers.get('strict-transport-security'), null);
    assert.equal(res.headers.get('x-propia'), 'si', 'las demas cabeceras si pasan');
  });

  it('no manda nada que identifique a quien esta trabajando', async () => {
    pedidos.length = 0;
    await fetch(url('/faltante.gif'), { headers: { cookie: 'yo=jorge', authorization: 'Bearer x' } });

    const visto = pedidos.at(-1)!;
    assert.equal(visto.headers.cookie, undefined, 'la cookie no sale de aqui');
    assert.equal(visto.headers.authorization, undefined);
    assert.equal(visto.headers['user-agent'], 'sitesync-dev');
  });
});

describe('paginas .asp', () => {
  it('como documento se arman en local, para que manden tus cambios', async () => {
    const res = await fetch(url('/index.asp'), { headers: { 'sec-fetch-dest': 'document' } });
    assert.match(await res.text(), /PORTADA LOCAL/);
  });

  it('pedidas por fetch van al servidor real, que es el unico con base de datos', async () => {
    const res = await fetch(url('/inventory-json.asp?limit=12'), {
      headers: { 'sec-fetch-dest': 'empty' },
    });
    const cuerpo = await res.text();

    assert.equal(cuerpo, '{"ok":true,"units":[]}');
    assert.doesNotMatch(cuerpo, /codigo de servidor/, 'no se manda el ASP sin ejecutar');
    assert.ok(pedidos.some((p) => p.url === '/inventory-json.asp?limit=12'), 'llego con su query');
  });

  it('los archivos internos de sitesync nunca se van al proxy', async () => {
    pedidos.length = 0;
    const res = await fetch(url(`/${MANIFEST_NAME}`));
    assert.equal(res.status, 404);
    assert.deepEqual(pedidos, [], 'ni siquiera se le pregunto al servidor');
  });
});

describe('cuando el sitio publicado no contesta', () => {
  it('responde 502 y dice a quien no pudo alcanzar', async () => {
    const raizSola = carpetaTemporal('proxy-caido');
    escribir(path.join(raizSola, 'stage', 'sitio'), 'index.asp', '<body>x</body>');
    // Un puerto donde no hay nada escuchando.
    const caido = await startDev(cfg(raizSola), 'sitio', {
      open: false,
      port: 0,
      upstream: 'http://127.0.0.1:1',
    });

    try {
      const res = await fetch(`${caido.url}/lo-que-sea.gif`);
      assert.equal(res.status, 502);
      assert.match(await res.text(), /could not reach http:\/\/127\.0\.0\.1:1/);
    } finally {
      await caido.close();
      borrar(raizSola);
    }
  });
});
