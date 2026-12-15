import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Fastify from 'fastify';
import { watch } from 'chokidar';
import { siteDirFor, hint } from './config.js';
import { INTERNAL_FILES, hashFile } from './manifest.js';
import { renderAspPage } from './asp.js';
import { proxyRequest, upstreamFor } from './proxy.js';
import {
  compilarLess,
  tieneLess,
  matarCompiladores,
  archivoPreview,
  CSS_SERVIDO,
} from './styles.js';

// Archivos que se tratan como página: se mandan como HTML y se les inyecta
// el script de recarga. OJO: el código de servidor (ASP, PHP) NO se ejecuta,
// se manda tal cual, así que esas partes no se ven como en el servidor real.
const PAGE_EXT = ['.html', '.htm', '.asp', '.aspx', '.php'];

// Nombres que se prueban cuando la URL apunta a una carpeta
const INDEX_FILES = ['index.html', 'index.htm', 'index.asp', 'default.asp', 'default.htm'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
};

// Script que se inyecta en cada HTML: escucha al servidor y recarga la página
// (o solo el CSS, si cambió un .css, para que no se pierda el estado).
const CLIENT_SCRIPT = `(() => {
  const es = new EventSource('/__sitesync/events');
  es.onopen = () => console.log('[sitesync] connected');

  const CAJA = '__sitesync_error';
  const AVISO = '__sitesync_aviso';

  function mostrarError(texto) {
    let caja = document.getElementById(CAJA);
    if (!caja) {
      caja = document.createElement('pre');
      caja.id = CAJA;
      caja.style.cssText =
        'position:fixed;z-index:2147483647;left:0;right:0;bottom:0;margin:0;padding:14px 18px;' +
        'background:#2b0f12;color:#ffb4b4;font:13px/1.5 ui-monospace,Consolas,monospace;' +
        'white-space:pre-wrap;border-top:3px solid #c0392b;max-height:45vh;overflow:auto';
      document.body.appendChild(caja);
    }
    caja.textContent = texto;
  }
  function quitarError() {
    document.getElementById(CAJA)?.remove();
  }

  // Compilar el LESS de estos sitios tarda un par de segundos. Sin un aviso,
  // parece que guardar no hizo nada: la pastilla aparece al guardar y se pone
  // verde cuando el CSS nuevo ya esta en la pagina.
  function aviso(texto, listo) {
    let caja = document.getElementById(AVISO);
    if (!caja) {
      caja = document.createElement('div');
      caja.id = AVISO;
      caja.style.cssText =
        'position:fixed;z-index:2147483646;right:14px;bottom:14px;padding:7px 13px;border-radius:999px;' +
        'font:12px/1 ui-sans-serif,system-ui,sans-serif;color:#fff;background:#1f2937;' +
        'box-shadow:0 2px 10px rgba(0,0,0,.3);transition:opacity .25s;pointer-events:none';
      document.body.appendChild(caja);
    }
    clearTimeout(caja.dataset.t);
    caja.textContent = texto;
    caja.style.background = listo ? '#15803d' : '#1f2937';
    caja.style.opacity = '1';
    if (listo) caja.dataset.t = setTimeout(() => { caja.style.opacity = '0'; }, 1000);
  }
  function quitarAviso() {
    const caja = document.getElementById(AVISO);
    if (caja) { clearTimeout(caja.dataset.t); caja.remove(); }
  }

  function recargarCss() {
    document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
      let url;
      try { url = new URL(link.href, location.href); } catch (e) { return; }
      // Las hojas del CDN no cambian: no tiene caso volver a pedirlas.
      if (url.origin !== location.origin) return;
      url.searchParams.set('_sync', Date.now());
      const nuevo = link.cloneNode();
      nuevo.href = url.toString();
      // El viejo se quita cuando el nuevo ya cargo, para que no haya un
      // parpadeo sin estilos en medio.
      const quitar = () => link.remove();
      nuevo.addEventListener('load', quitar, { once: true });
      nuevo.addEventListener('error', quitar, { once: true });
      link.after(nuevo);
    });
  }

  es.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'building') {
      aviso('compiling styles...');
      return;
    }
    if (msg.type === 'error') {
      quitarAviso();
      mostrarError(msg.message);
      return;
    }
    if (msg.type === 'css') {
      quitarError();
      recargarCss();
      aviso('styles updated', true);
      return;
    }
    location.reload();
  };
})();`

// Chrome se instala por usuario o por maquina, asi que hay que buscarlo en
// los dos lados antes de rendirse y usar el navegador por defecto.
function rutasDeChrome() {
  if (process.platform !== 'win32') return [];
  const bases = [
    process.env.LOCALAPPDATA,
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
  ].filter(Boolean);
  return bases.map((base) => path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
}

function abrirNavegador(url) {
  const chrome = rutasDeChrome().find((ruta) => fs.existsSync(ruta));
  try {
    if (chrome) {
      spawn(chrome, ['--new-window', url], { detached: true, stdio: 'ignore' }).unref();
      console.log('Opening Chrome...');
      return;
    }
    const [cmd, args] =
      process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : process.platform === 'darwin'
          ? ['open', [url]]
          : ['xdg-open', [url]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
    console.log('Chrome was not found, opening the default browser instead.');
  } catch (err) {
    console.log(`Could not open the browser (${err.message}). Open ${url} yourself.`);
  }
}

function puertoLibre(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

// Con un sitio por comando es normal tener dos dev abiertos a la vez,
// asi que el segundo se corre al siguiente puerto en vez de fallar.
async function elegirPuerto(desde) {
  for (let port = desde; port < desde + 10; port += 1) {
    if (await puertoLibre(port)) return port;
    console.log(`Port ${port} is busy.`);
  }
  throw new Error(`Ports ${desde}-${desde + 9} are all busy. Free one or pass --port.`);
}

export async function startDev(
  cfg,
  folder,
  { open = true, port, proxy = true, upstream, endpoints } = {},
) {
  const siteDir = siteDirFor(cfg, folder);
  if (!fs.existsSync(siteDir)) {
    throw new Error(`${folder} is not downloaded yet. Run: ${hint(cfg, 'init', folder)}`);
  }
  console.log(`Site: ${cfg.envName}/${folder}   (${cfg.envLabel})`);

  const conLess = tieneLess(siteDir);
  if (conLess) {
    const r = await compilarLess(siteDir);
    if (r.ok) {
      console.log(
        `LESS compiled: less/custom.less -> ${r.bytes} bytes, ${r.imports} import(s), ${r.ms} ms`,
      );
    } else {
      console.log(`LESS failed: ${r.donde ? r.donde + ': ' : ''}${r.error}`);
      console.log("  Serving the site's styles.css as it is. Run: sitesync platform");
    }
  }

  const origen = proxy ? (upstream ?? upstreamFor(cfg, folder)).replace(/\/+$/, '') : '';
  const origenEndpoints = proxy ? (endpoints ?? cfg.endpointsUrl ?? '').replace(/\/+$/, '') : '';

  const app = Fastify({ logger: false });
  const clients = new Set();
  // Los includes que no se bajaron con el sitio se avisan una sola vez,
  // no en cada recarga.
  const avisados = new Set();

  // Las respuestas de los endpoints se guardan un minuto, igual que su propio
  // cache, para no pedirlas en cada recarga mientras editas el CSS.
  const cache = new Map();
  const CACHE_TTL_MS = 60000;

  async function traerEndpoint(ruta) {
    if (!origenEndpoints) return null;
    const url = origenEndpoints + ruta;
    const guardado = cache.get(url);
    if (guardado && Date.now() - guardado.at < CACHE_TTL_MS) return guardado.cuerpo;
    const res = await fetch(url, {
      headers: { accept: '*/*', 'user-agent': 'sitesync-dev' },
    });
    if (!res.ok) return null;
    const cuerpo = await res.text();
    cache.set(url, { at: Date.now(), cuerpo });
    return cuerpo;
  }

  function broadcast(message) {
    const data = `data: ${JSON.stringify(message)}\n\n`;
    for (const res of clients) res.write(data);
  }

  // Conexión en tiempo real (Server-Sent Events)
  app.get('/__sitesync/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': conectado\n\n');
    clients.add(res);
    req.raw.on('close', () => clients.delete(res));
  });

  app.get('/__sitesync/client.js', (req, reply) => {
    reply.type('text/javascript; charset=utf-8').send(CLIENT_SCRIPT);
  });

  // Sirve los archivos del sitio local
  async function serveFile(req, reply) {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.join(siteDir, urlPath);

    // Evita salir de la carpeta del sitio
    if (!file.startsWith(siteDir)) {
      return reply.code(403).send('Forbidden');
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      const dir = file;
      const encontrado = INDEX_FILES.find((name) => fs.existsSync(path.join(dir, name)));
      file = path.join(dir, encontrado ?? INDEX_FILES[0]);
    }

    // La pagina pide /styles/styles.css: se le da el compilado de ahora, no el
    // que venia del servidor. El archivo del sitio no se toca.
    if (conLess && urlPath === CSS_SERVIDO && fs.existsSync(archivoPreview(siteDir))) {
      return reply
        .type('text/css; charset=utf-8')
        .header('cache-control', 'no-store')
        .send(fs.createReadStream(archivoPreview(siteDir)));
    }

    const ext = path.extname(file).toLowerCase();
    const esPagina = PAGE_EXT.includes(ext);
    const existe = fs.existsSync(file) && fs.statSync(file).isFile();
    const esInterno = INTERNAL_FILES.includes(path.basename(file));

    // La pagina que se esta viendo se arma en local, para que tus cambios
    // manden. Pero un .asp pedido por fetch (los endpoints *-json.asp) no se
    // puede responder aqui: solo el servidor real tiene la base de datos.
    const destino = req.headers['sec-fetch-dest'] ?? 'document';
    const esDocumento = destino === 'document' || destino === 'iframe';

    if (origen && !esInterno && ((esPagina && !esDocumento) || !existe)) {
      return proxyRequest(origen, req.url, req, reply);
    }
    if (!existe || esInterno) {
      return reply.code(404).type('text/plain; charset=utf-8').send('404 Not found');
    }
    const type = esPagina ? 'text/html; charset=utf-8' : (MIME[ext] ?? 'application/octet-stream');

    if (esPagina) {
      const {
        html: armado,
        resueltos,
        faltantes,
        snippets: traidos,
        snippetsFallidos,
        featured,
        featuredError,
        slideshow,
        slideshowError,
      } = await renderAspPage(file, siteDir, {
        fetchEndpoint: traerEndpoint,
        origen: origenEndpoints,
        origenSitio: origen,
      });
      const rel = path.relative(siteDir, file).split(path.sep).join('/');
      console.log(
        `[page] ${rel}  ${resueltos.length} include(s) resolved` +
          (faltantes.length ? `, ${faltantes.length} not downloaded` : '') +
          (traidos.length ? `, ${traidos.length} snippet(s) from the endpoints` : '') +
          (snippetsFallidos.length ? `, ${snippetsFallidos.length} snippet(s) unavailable` : '') +
          (featured ? `, ${featured} featured unit(s)` : '') +
          (slideshow ? `, ${slideshow} slideshow(s)` : ''),
      );
      if (featuredError) console.log(`        featured inventory: ${featuredError}`);
      if (slideshowError) console.log(`        slideshow: ${slideshowError}`);
      for (const falta of faltantes) {
        if (avisados.has(falta)) continue;
        avisados.add(falta);
        console.log(`        not downloaded with the site: ${falta}`);
      }

      const tag = '<script src="/__sitesync/client.js"></script>';
      const idx = armado.toLowerCase().lastIndexOf('</body>');
      const html = idx === -1 ? armado + tag : armado.slice(0, idx) + tag + armado.slice(idx);
      return reply.type(type).send(html);
    }

    return reply.type(type).send(fs.createReadStream(file));
  }

  app.get('/', serveFile);
  app.get('/*', serveFile);

  // Vigila cambios en la carpeta local
  const watcher = watch(siteDir, {
    ignoreInitial: true,
    ignored: (p) => p.split(/[\\/]/).some((seg) => cfg.ignore.includes(seg) || INTERNAL_FILES.includes(seg)),
  });

  // OneDrive vuelve a tocar el archivo despues de sincronizarlo, asi que el
  // mismo guardado llega dos veces. Se compara el contenido con el de la vez
  // anterior y se ignora lo que no cambio de verdad.
  const huellas = new Map();

  // Un solo guardado dispara mas de un evento (los editores y OneDrive escriben
  // en dos pasos) y compilar tarda mas de un segundo: se agrupan los avisos y
  // nunca corre mas de una compilacion a la vez.
  let temporizador = null;
  let compilando = false;
  let pendiente = null;

  async function compilarYAvisar(rel) {
    compilando = true;
    try {
      const r = await compilarLess(siteDir);
      if (r.ok) {
        console.log(`[less] compiled in ${r.ms} ms (${r.bytes} bytes)`);
        broadcast({ type: 'css', file: rel });
      } else {
        const donde = r.donde ? `${r.donde}: ` : '';
        console.log(`[less] ${donde}${r.error}`);
        broadcast({ type: 'error', message: `LESS error\n${donde}${r.error}` });
      }
    } finally {
      compilando = false;
      const siguiente = pendiente;
      pendiente = null;
      if (siguiente) await compilarYAvisar(siguiente);
    }
  }

  function pedirCompilacion(rel) {
    // El aviso sale de inmediato, antes de compilar: asi se ve que el guardado
    // llego, aunque el CSS tarde un par de segundos en estar listo.
    broadcast({ type: 'building', file: rel });
    if (compilando) {
      pendiente = rel;
      return;
    }
    clearTimeout(temporizador);
    temporizador = setTimeout(() => compilarYAvisar(rel), 50);
  }

  const onChange = (event) => async (file) => {
    const rel = path.relative(siteDir, file).split(path.sep).join('/');

    if (event === 'unlink') {
      huellas.delete(rel);
    } else {
      let huella;
      try {
        huella = hashFile(file);
      } catch {
        return; // desaparecio mientras se leia
      }
      if (huellas.get(rel) === huella) return;
      huellas.set(rel, huella);
    }

    console.log(`[${event}] ${rel}`);

    // Guardar un .less no cambia nada por si solo: hay que recompilar y
    // recargar solo las hojas de estilo, para no perder el scroll.
    if (conLess && rel.toLowerCase().endsWith('.less')) {
      pedirCompilacion(rel);
      return;
    }

    const isCss = event === 'change' && rel.toLowerCase().endsWith('.css');
    broadcast({ type: isCss ? 'css' : 'reload', file: rel });
  };
  watcher.on('add', onChange('add'));
  watcher.on('change', onChange('change'));
  watcher.on('unlink', onChange('unlink'));

  // Mantiene viva la conexión a través de proxies o antivirus
  const ping = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n');
  }, 25000);

  let cerrando = false;
  const shutdown = async () => {
    // Un segundo Ctrl+C no espera nada.
    if (cerrando) process.exit(0);
    cerrando = true;

    clearInterval(ping);
    clearTimeout(temporizador);
    matarCompiladores();

    // Las conexiones del canal de recarga son de las que no terminan solas, y
    // app.close() espera a que no quede ninguna: por eso Ctrl+C no mataba el
    // servidor. Hay que tumbarlas a mano.
    for (const res of clients) {
      try {
        res.end();
      } catch {}
      try {
        res.destroy?.();
      } catch {}
    }
    clients.clear();

    // Y si algo mas se queda colgado, nos vamos de todos modos.
    const plazo = setTimeout(() => process.exit(0), 1500);
    plazo.unref?.();

    try {
      await watcher.close();
    } catch {}
    try {
      await app.close();
    } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const elegido = await elegirPuerto(Number(port ?? cfg.devPort));
  await app.listen({ port: elegido, host: '127.0.0.1' });

  const url = `http://localhost:${elegido}`;
  console.log(`Serving ${siteDir}`);
  if (conLess) console.log('Styles come from less/custom.less, compiled on save');
  if (origen) console.log(`Anything not here is fetched from ${origen}`);
  if (origenEndpoints && origenEndpoints !== origen) {
    console.log(`Backend-only blocks come from ${origenEndpoints}`);
  }
  console.log(`Live at ${url}`);
  if (open) abrirNavegador(url);
  console.log('Edit the files in the local folder; the browser refreshes itself. Ctrl+C to stop.');
}
