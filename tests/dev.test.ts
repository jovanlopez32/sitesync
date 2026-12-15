import './entorno-de-prueba.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startDev, type DevServer } from '../src/dev.ts';
import { MANIFEST_NAME } from '../src/manifest.ts';
import type { Config } from '../src/types.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

// Un sitio de mentira, con lo justo para que dev tenga algo que servir.
let raiz: string;
let server: DevServer;

const cfg = (localRoot: string): Config =>
  ({
    envName: 'stage',
    envLabel: 'stage (testing)',
    localRoot,
    ignore: ['node_modules'],
    devPort: 3400,
    endpointsUrl: '',
    previewUrl: '',
  }) as unknown as Config;

before(async () => {
  raiz = carpetaTemporal('dev');
  const siteDir = path.join(raiz, 'stage', 'sitio');

  escribir(siteDir, 'includes/cabecera.inc', '<head><link rel="stylesheet" href="/styles/styles.css"></head>');
  escribir(
    siteDir,
    'index.asp',
    '<!--#include file="includes/cabecera.inc"--><body><% Response.Write("x") %>PORTADA</body>',
  );
  escribir(siteDir, 'sub/index.html', '<body>SUBCARPETA</body>');
  escribir(siteDir, 'less/custom.less', '.portada { color: #112233; }');
  escribir(siteDir, 'styles/styles.css', 'EL DEL SERVIDOR');
  escribir(siteDir, 'images/logo.png', 'no-es-un-png-de-verdad');
  escribir(siteDir, 'datos.raro', 'contenido');
  escribir(siteDir, MANIFEST_NAME, '{"index.asp":"abc"}');
  escribir(raiz, 'secreto.txt', 'ESTO NO SE PUEDE SERVIR');

  // open: false para no abrir Chrome; proxy: false para no salir a la red.
  server = await startDev(cfg(raiz), 'sitio', { open: false, proxy: false, port: 0 });
});

after(async () => {
  await server?.close();
  borrar(raiz);
});

// El puerto 0 no existe como tal: elegirPuerto arranca en el y sube.
const url = (ruta: string) => `${server.url}${ruta}`;

describe('paginas', () => {
  it('sirve la portada con los includes ya resueltos', async () => {
    const res = await fetch(url('/'));
    const html = await res.text();

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    assert.match(html, /PORTADA/);
    assert.match(html, /<link rel="stylesheet"/, 'el <head> vive en un include');
    assert.doesNotMatch(html, /Response\.Write/, 'el ASP no se ejecuta ni se imprime');
  });

  it('le inyecta el script de recarga antes de </body>', async () => {
    const html = await (await fetch(url('/'))).text();
    assert.match(html, /<script src="\/__sitesync\/client\.js"><\/script>\s*<\/body>/);
  });

  it('agrega el andamiaje del viewport que espera el carrusel', async () => {
    const html = await (await fetch(url('/'))).text();
    assert.match(html, /dvSIZECONTROL/);
  });

  it('una carpeta se resuelve a su index', async () => {
    const html = await (await fetch(url('/sub/'))).text();
    assert.match(html, /SUBCARPETA/);
  });

  it('el script inyectado es JavaScript valido', async () => {
    // Si este script tiene un error de sintaxis, la recarga en vivo entera deja
    // de funcionar en silencio: el navegador no ejecuta nada y no hay aviso.
    const js = await (await fetch(url('/__sitesync/client.js'))).text();
    assert.doesNotThrow(() => new Function(js), 'el script no parsea');
  });

  it('sabe cambiar una imagen en su sitio sin recargar la pagina', async () => {
    const js = await (await fetch(url('/__sitesync/client.js'))).text();

    // Se saca la funcion del script y se corre contra un DOM de mentira.
    const desde = js.indexOf('function recargarMedia');
    assert.ok(desde > 0, 'recargarMedia tiene que estar en el script');
    const hasta = js.indexOf('\n  }', desde) + 4;
    const fuente = js.slice(desde, hasta);

    const hechos: Array<[string, string]> = [];
    const elemento = (tag: string, attrs: Record<string, string>) => ({
      tagName: tag,
      getAttribute: (k: string) => attrs[k] ?? null,
      setAttribute: (k: string, v: string) => {
        attrs[k] = v;
        hechos.push([k, v]);
      },
    });

    const elementos: Record<string, unknown[]> = {
      'img[src], source[src], video[poster]': [
        elemento('IMG', { src: '/images/hero.jpg' }),
        elemento('IMG', { src: '/images/otra.jpg' }),
        elemento('IMG', { src: 'https://cdn.test/images/hero.jpg' }),
      ],
      '[style*="url("]': [
        elemento('DIV', { style: 'background-image:url(/images/hero.jpg)' }),
      ],
    };

    const contexto = {
      location: { href: 'http://127.0.0.1/index.asp', origin: 'http://127.0.0.1' },
      document: {
        querySelectorAll: (sel: string) => ({
          forEach: (fn: (el: unknown) => void) => (elementos[sel] ?? []).forEach(fn),
        }),
      },
      URL,
      Date,
    };

    const recargarMedia = new Function(
      'location', 'document', 'URL', 'Date',
      `${fuente}; return recargarMedia;`,
    )(contexto.location, contexto.document, contexto.URL, contexto.Date);

    const n = recargarMedia('images/hero.jpg');

    assert.equal(n, 2, 'la imagen del sitio y el fondo del style, no la del CDN');
    assert.equal(hechos.length, 2);
    for (const [, valor] of hechos) {
      assert.match(valor, /_sync=\d+/, 'lleva sello para saltarse la cache');
      assert.match(valor, /images\/hero\.jpg/);
    }
    assert.doesNotMatch(hechos.map((h) => h[1]).join(' '), /cdn\.test/);
  });

  it('sirve el script de recarga', async () => {
    const res = await fetch(url('/__sitesync/client.js'));
    const js = await res.text();

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /javascript/);
    assert.match(js, /EventSource\('\/__sitesync\/events'\)/);
  });
});

describe('archivos', () => {
  it('manda el content-type correcto segun la extension', async () => {
    const res = await fetch(url('/images/logo.png'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
  });

  it('una extension desconocida se manda como binario', async () => {
    const res = await fetch(url('/datos.raro'));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /application\/octet-stream/);
  });

  it('sirve el CSS compilado donde la pagina pide styles/styles.css', async () => {
    const res = await fetch(url('/styles/styles.css'));
    const css = await res.text();

    assert.equal(res.status, 200);
    assert.match(css, /\.portada/, 'es el compilado de custom.less');
    assert.doesNotMatch(css, /EL DEL SERVIDOR/, 'no es el que vino del servidor');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  it('sin proxy, lo que no existe es un 404', async () => {
    const res = await fetch(url('/no-existe.html'));
    assert.equal(res.status, 404);
  });

  it('los archivos internos de sitesync no se sirven', async () => {
    const res = await fetch(url(`/${MANIFEST_NAME}`));
    assert.equal(res.status, 404);
  });

  it('no se puede salir de la carpeta del sitio', async () => {
    for (const ruta of ['/%2e%2e/secreto.txt', '/..%2fsecreto.txt', '/sub/%2e%2e/%2e%2e/secreto.txt']) {
      const res = await fetch(url(ruta));
      const cuerpo = await res.text();
      assert.doesNotMatch(cuerpo, /ESTO NO SE PUEDE SERVIR/, `se filtro por ${ruta}`);
    }
  });
});

describe('recarga en vivo', () => {
  it('guardar un .less compila y avisa por el canal de eventos', async () => {
    const corte = new AbortController();
    const res = await fetch(url('/__sitesync/events'), { signal: corte.signal });
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);

    const mensajes: Array<{ type: string; file?: string }> = [];
    const leer = (async () => {
      const lector = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (mensajes.length < 2) {
        const { done, value } = await lector.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        for (const linea of buffer.split('\n')) {
          if (linea.startsWith('data: ')) mensajes.push(JSON.parse(linea.slice(6)));
        }
        buffer = '';
      }
    })();

    // El watcher compara el contenido, asi que el cambio tiene que ser real.
    const siteDir = path.join(raiz, 'stage', 'sitio');
    fs.writeFileSync(path.join(siteDir, 'less', 'custom.less'), '.portada { color: #445566; }');

    await leer;
    corte.abort();

    assert.deepEqual(
      mensajes.map((m) => m.type),
      ['building', 'css'],
      'primero avisa que esta compilando, luego que el CSS ya esta',
    );
    assert.equal(mensajes[1]?.file, 'less/custom.less');

    const css = await (await fetch(url('/styles/styles.css'))).text();
    assert.match(css, /#445566/, 'el CSS servido ya es el nuevo');
  });
});

// Junta los primeros n mensajes del canal de eventos mientras corre `hacer`.
async function escuchar(
  n: number,
  hacer: () => void,
  ms = 8000,
): Promise<Array<{ type: string; file?: string }>> {
  const corte = new AbortController();
  const res = await fetch(url('/__sitesync/events'), { signal: corte.signal });
  const mensajes: Array<{ type: string; file?: string }> = [];
  const lector = res.body!.getReader();
  const decoder = new TextDecoder();

  const leer = (async () => {
    let buffer = '';
    while (mensajes.length < n) {
      const { done, value } = await lector.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (const linea of buffer.split('\n')) {
        if (linea.startsWith('data: ')) mensajes.push(JSON.parse(linea.slice(6)));
      }
      buffer = '';
    }
  })();

  hacer();
  // El tope evita que la prueba se cuelgue si el mensaje no llega nunca.
  await Promise.race([leer, new Promise((ok) => setTimeout(ok, ms).unref())]);
  corte.abort();
  return mensajes;
}

describe('parche en sitio', () => {
  const siteDir = () => path.join(raiz, 'stage', 'sitio');

  it('sirve el HTML armado, sin el script inyectado', async () => {
    const res = await fetch(url('/__sitesync/page?ruta=%2Findex.asp'));
    const html = await res.text();

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(html, /PORTADA/);
    assert.match(html, /stylesheet/, 'los includes vienen resueltos, igual que en la pagina');
    assert.doesNotMatch(
      html,
      /__sitesync\/client\.js/,
      'sin el script: se compara lo que arma el servidor, no lo que corre el navegador',
    );
    assert.doesNotMatch(html, /<%/, 'el ASP ya viene quitado');
  });

  it('resuelve una carpeta a su indice', async () => {
    const res = await fetch(url('/__sitesync/page?ruta=%2Fsub%2F'));
    assert.equal(res.status, 200);
    assert.match(await res.text(), /SUBCARPETA/);
  });

  it('no deja salir de la carpeta del sitio ni pedir algo que no es pagina', async () => {
    const fuera = await fetch(url('/__sitesync/page?ruta=%2F..%2F..%2Fsecreto.txt'));
    assert.equal(fuera.status, 403);

    const noPagina = await fetch(url('/__sitesync/page?ruta=%2Fstyles%2Fstyles.css'));
    assert.equal(noPagina.status, 404);

    const noExiste = await fetch(url('/__sitesync/page?ruta=%2Fno-esta.asp'));
    assert.equal(noExiste.status, 404);
  });

  it('guardar una pagina pide un parche, no una recarga', async () => {
    const mensajes = await escuchar(1, () => {
      fs.writeFileSync(
        path.join(siteDir(), 'index.asp'),
        '<!--#include file="includes/cabecera.inc"--><body>PORTADA CAMBIADA</body>',
      );
    });

    assert.deepEqual(
      mensajes.map((m) => m.type),
      ['html'],
      'con type reload el navegador recargaria entero y perderia el scroll',
    );
    assert.equal(mensajes[0]?.file, 'index.asp');

    const html = await (await fetch(url('/__sitesync/page?ruta=%2Findex.asp'))).text();
    assert.match(html, /PORTADA CAMBIADA/, 'el HTML nuevo ya esta listo para el parche');
  });

  it('guardar un include tambien se parchea', async () => {
    const mensajes = await escuchar(1, () => {
      fs.writeFileSync(
        path.join(siteDir(), 'includes', 'cabecera.inc'),
        '<head><link rel="stylesheet" href="/styles/styles.css"><meta name="x"></head>',
      );
    });

    assert.deepEqual(mensajes.map((m) => m.type), ['html']);
    assert.equal(mensajes[0]?.file, 'includes/cabecera.inc');
  });

  it('los temporales de los editores no mueven nada', async () => {
    // sed deja un sedXXXXXX, vim un .swp, OneDrive un .tmp. Cada uno de estos
    // forzaba antes una recarga completa de la pagina, sin motivo.
    const mensajes = await escuchar(1, () => {
      fs.writeFileSync(path.join(siteDir(), 'sedAbC123'), 'basura');
      fs.writeFileSync(path.join(siteDir(), '.index.asp.swp'), 'basura');
      fs.writeFileSync(path.join(siteDir(), 'index.asp.tmp'), 'basura');
      fs.writeFileSync(path.join(siteDir(), 'index.asp~'), 'basura');
      // Este si es de verdad, y tiene que llegar: prueba que el canal servia.
      fs.writeFileSync(
        path.join(siteDir(), 'index.asp'),
        '<!--#include file="includes/cabecera.inc"--><body>DESPUES DE LOS TEMPORALES</body>',
      );
    }, 4000);

    assert.deepEqual(
      mensajes.map((m) => m.file),
      ['index.asp'],
      'solo avisa del archivo de verdad',
    );
  });
});

describe('script del cliente: el parcheador', () => {
  let js = '';
  before(async () => {
    js = await (await fetch(url('/__sitesync/client.js'))).text();
  });

  it('llega entero y se puede parsear', () => {
    // Es un solo IIFE: un error de sintaxis mata TODA la recarga en vivo.
    assert.doesNotThrow(() => new Function(js));
    assert.match(js, /parchearPagina/);
    assert.match(js, /__sitesync\/page/);
  });

  it('las barras invertidas sobreviven al template literal', () => {
    // Vive dentro de un `...`, asi que \\s hay que escribirlo doble. Si no,
    // llega /s+/ y firma() parte las clases donde no debe, en silencio.
    assert.match(js, /\/\\s\+\//, 'firma() separa clases con \\s+, no con s+');
    assert.doesNotMatch(js, /split\(\/s\+\/\)/, 'no quedo un /s+/ roto');
  });

  it('guarda el scroll antes de recargar', () => {
    assert.match(js, /sessionStorage\.setItem\('__sitesync_scroll'/);
    assert.match(js, /scrollTo\(0, Number\(y\) \|\| 0\)/);
  });

  it('solo reemplaza si lo vivo sigue igual a lo que mando el servidor', () => {
    // Es la unica garantia de que no se pisa lo que meten los plugins del
    // sitio (DS-Carousel clona slides, jQuery inyecta precios).
    assert.match(js, /vivo\.outerHTML !== viejo\.outerHTML/);
  });

  it('un cambio con <script> se recarga de verdad', () => {
    // innerHTML no ejecuta scripts: parchearlo dejaria la pagina a medias.
    assert.match(js, /<script/);
    assert.match(js, /brings a <script>/);
  });
});
