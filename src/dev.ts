import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ServerResponse } from 'node:http';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { watch } from 'chokidar';
import { siteDirFor, hint } from './config.ts';
import { INTERNAL_FILES, hashFile } from './manifest.ts';
import { renderAspPage } from './asp.ts';
import { proxyRequest, upstreamFor } from './proxy.ts';
import { mensajeDeError } from './errors.ts';
import {
  compilarLess,
  tieneLess,
  matarCompiladores,
  archivoPreview,
  CSS_SERVIDO,
} from './styles.ts';
import type { Config, DevMessage } from './types.ts';

// Archivos que se tratan como página: se mandan como HTML y se les inyecta
// el script de recarga. OJO: el código de servidor (ASP, PHP) NO se ejecuta,
// se manda tal cual, así que esas partes no se ven como en el servidor real.
const PAGE_EXT = ['.html', '.htm', '.asp', '.aspx', '.php'];

// Al guardar una imagen no hace falta recargar la pagina entera: basta con
// cambiarla donde este, igual que con el CSS, y asi no se pierde el scroll ni
// se vuelven a correr los carruseles.
const MEDIA_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.avif'];

// Lo que dejan los editores y los sincronizadores al guardar: vim y emacs sus
// swap, sed su temporal con nombre al azar, OneDrive sus .tmp. No son cambios
// del sitio, y antes cada uno forzaba una recarga completa de la pagina.
const TEMPORALES =
  /(^|[\\/])(\.#|~\$|sed[A-Za-z0-9]{6}$|4913$)|\.(swp|swo|swx|swpx|tmp|temp|bak|orig|part|crdownload)$|~$/i;

// Nombres que se prueban cuando la URL apunta a una carpeta
const INDEX_FILES = ['index.html', 'index.htm', 'index.asp', 'default.asp', 'default.htm'];

const MIME: Record<string, string> = {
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

// Lo que startDev devuelve, para poder cerrarlo desde fuera (las pruebas lo
// usan; el CLI lo ignora y deja que Ctrl+C se encargue).
export interface DevServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export interface DevOptions {
  open?: boolean;
  port?: string | number;
  proxy?: boolean;
  upstream?: string;
  endpoints?: string;
}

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

  // OJO: esto vive dentro de un template literal, asi que las barras
  // invertidas de las expresiones regulares van dobles. Sin eso \\/ llega como
  // / y \\s como s, y el navegador recibe una regex invalida que tumba TODA la
  // recarga en vivo, en silencio. Lo cubre una prueba.
  // Cambia la imagen donde aparezca. Si no se encontro en ninguna parte (por
  // ejemplo porque la pone el CSS), devuelve 0 y se recarga como antes.
  function recargarMedia(ruta) {
    const sello = Date.now();
    let n = 0;
    const nueva = (valor) => {
      if (!valor) return null;
      try {
        const url = new URL(valor, location.href);
        if (url.origin !== location.origin) return null;
        if (url.pathname.replace(/^\\/+/, '') !== ruta) return null;
        url.searchParams.set('_sync', sello);
        return url.toString();
      } catch (err) { return null; }
    };

    document.querySelectorAll('img[src], source[src], video[poster]').forEach((el) => {
      const attr = el.tagName === 'VIDEO' ? 'poster' : 'src';
      const u = nueva(el.getAttribute(attr));
      if (u) { el.setAttribute(attr, u); n += 1; }
    });

    document.querySelectorAll('[style*="url("]').forEach((el) => {
      const style = el.getAttribute('style');
      const m = style.match(/url\\(\\s*['"]?([^'")]+)/i);
      if (!m) return;
      const u = nueva(m[1]);
      if (u) { el.setAttribute('style', style.replace(m[1], u)); n += 1; }
    });

    return n;
  }

  // --- parche en sitio ---------------------------------------------------
  // htmlBase es el HTML que el servidor armo para lo que hay ahora en
  // pantalla. Comparar el HTML viejo del servidor contra el nuevo dice que
  // cambio EL AUTOR. Comparar contra el DOM vivo no serviria: los plugins del
  // sitio (DS-Carousel clona slides, multislider, stdlib.js mete divs al
  // principio del body) lo dejan con 50 nodos de diferencia desde el arranque.
  let htmlBase = null;
  let parcheando = false;
  let pendiente = false;
  // Por que se tuvo que recargar: se imprime en la consola, que es donde se
  // puede ver si un cambio dejo de parchearse y desde cuando.
  let motivo = '';

  async function traerPagina() {
    const u = new URL('/__sitesync/page', location.href);
    u.searchParams.set('ruta', location.pathname);
    try {
      const res = await fetch(u.toString(), { cache: 'no-store' });
      return res.ok ? await res.text() : null;
    } catch (err) {
      return null;
    }
  }

  // Si al final hay que recargar, al menos no perder el sitio donde estabas:
  // en una pagina de 5000 px, volver arriba en cada guardado es lo que mas
  // estorba de recargar.
  function recargar(porque) {
    if (porque) console.log('[sitesync] full reload: ' + porque);
    try { sessionStorage.setItem('__sitesync_scroll', String(window.scrollY)); } catch (err) {}
    location.reload();
  }
  try {
    const y = sessionStorage.getItem('__sitesync_scroll');
    if (y !== null) {
      sessionStorage.removeItem('__sitesync_scroll');
      const volver = () => window.scrollTo(0, Number(y) || 0);
      addEventListener('load', () => { volver(); setTimeout(volver, 300); });
    }
  } catch (err) {}

  // Con que se reconoce un elemento entre sus hermanos. Por firma y no por
  // posicion, porque stdlib.js inserta divs al principio del body y correria
  // todos los indices.
  function firma(el) {
    const cls = typeof el.className === 'string'
      ? el.className.trim().split(/\\s+/).filter(Boolean).sort().join('.')
      : '';
    return el.tagName + '#' + (el.id || '') + (cls ? '.' + cls : '');
  }

  function localizar(vivoPadre, nodoViejo) {
    const f = firma(nodoViejo);
    const iguales = [];
    for (const el of vivoPadre.children) if (firma(el) === f) iguales.push(el);
    return iguales.length === 1 ? iguales[0] : null;
  }

  function igualAtributos(a, b) {
    if (a.attributes.length !== b.attributes.length) return false;
    for (const at of a.attributes) if (b.getAttribute(at.name) !== at.value) return false;
    return true;
  }

  // Solo el texto que cuelga directo del nodo, sin lo de los hijos.
  function textoSuelto(el) {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue;
    return t;
  }

  // Anota los reemplazos minimos que hacen falta en el DOM vivo. Devuelve
  // false cuando no puede garantizarlos; ahi se recarga, como siempre.
  function planear(viejo, nuevo, vivo, parches, hondo) {
    if (viejo.outerHTML === nuevo.outerHTML) return true;
    if (hondo > 50) { motivo = 'nesting too deep'; return false; }

    const hv = [];
    const hn = [];
    for (const el of viejo.children) hv.push(el);
    for (const el of nuevo.children) hn.push(el);

    // Se puede bajar un nivel mas solo si la diferencia esta adentro: mismo
    // tag, mismos atributos, mismo texto suelto y los hijos emparejan uno a
    // uno. Si no, el cambio es de este nodo y se reemplaza entero.
    const adentro =
      viejo.tagName === nuevo.tagName &&
      hv.length > 0 &&
      hv.length === hn.length &&
      igualAtributos(viejo, nuevo) &&
      textoSuelto(viejo) === textoSuelto(nuevo) &&
      hv.every((el, i) => firma(el) === firma(hn[i]));

    if (!adentro) {
      // Se reemplaza, pero solo si lo que hay vivo sigue siendo identico a lo
      // que mando el servidor. Si no, aqui metio mano un plugin y no es
      // nuestro para tocarlo.
      if (vivo.outerHTML !== viejo.outerHTML) {
        motivo = 'a plugin owns <' + vivo.tagName.toLowerCase() + ' class="' + (vivo.className || '') + '">';
        return false;
      }
      parches.push([vivo, nuevo.outerHTML]);
      return true;
    }

    for (let i = 0; i < hv.length; i += 1) {
      // Lo que el autor no toco ni se busca: asi los divs duplicados de
      // stdlib.js nunca llegan a localizar(), que fallaria por ambiguos.
      if (hv[i].outerHTML === hn[i].outerHTML) continue;
      const lv = localizar(vivo, hv[i]);
      if (!lv) {
        motivo = 'cannot pin down <' + hv[i].tagName.toLowerCase() + ' class="' + (hv[i].className || '') + '"> in the live page';
        return false;
      }
      if (!planear(hv[i], hn[i], lv, parches, hondo + 1)) return false;
    }
    return true;
  }

  function aplicar(parches) {
    for (const par of parches) {
      // <template> parsea cualquier fragmento sin contexto, hasta un <li>
      // suelto, que en un <div> se perderia.
      const t = document.createElement('template');
      t.innerHTML = par[1];
      const nodo = t.content.firstElementChild;
      if (!nodo) return false;
      par[0].replaceWith(nodo);
    }
    return true;
  }

  async function parchearPagina() {
    // Si llega otro guardado mientras este se aplica, no se tira: se encola,
    // o el cambio se quedaria sin pintar hasta el guardado siguiente.
    if (parcheando) { pendiente = true; return; }
    parcheando = true;
    try {
      const nuevo = await traerPagina();
      if (nuevo === null || htmlBase === null) { recargar('no baseline to compare against'); return; }
      if (nuevo === htmlBase) { aviso('no changes', true); return; }

      const dv = new DOMParser().parseFromString(htmlBase, 'text/html');
      const dn = new DOMParser().parseFromString(nuevo, 'text/html');
      const parches = [];
      motivo = 'nothing to patch';
      let ok = planear(dv.body, dn.body, document.body, parches, 0) && parches.length > 0;
      // Un <script> insertado por innerHTML no se ejecuta, asi que un cambio
      // que traiga scripts se recarga de verdad en vez de quedar a medias.
      if (ok && parches.some((p) => /<script/i.test(p[1]))) { ok = false; motivo = 'the change brings a <script>'; }
      if (ok && !aplicar(parches)) { ok = false; motivo = 'could not parse the new markup'; }
      if (!ok) { recargar(motivo); return; }

      if (dn.title !== dv.title) document.title = dn.title;
      htmlBase = nuevo;
      aviso('updated in place', true);
    } catch (err) {
      recargar('patching threw: ' + err);
    } finally {
      parcheando = false;
      if (pendiente) { pendiente = false; void parchearPagina(); }
    }
  }

  traerPagina().then((h) => { htmlBase = h; });

  es.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'media') {
      quitarError();
      if (recargarMedia(msg.file)) { aviso('image updated', true); return; }
      recargar();
      return;
    }
    if (msg.type === 'html') {
      quitarError();
      void parchearPagina();
      return;
    }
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
    recargar(msg.file ? msg.file + ' changed' : 'the server asked for it');
  };
})();`;

// Chrome se instala por usuario o por maquina, asi que hay que buscarlo en
// los dos lados antes de rendirse y usar el navegador por defecto.
function rutasDeChrome(): string[] {
  if (process.platform !== 'win32') return [];
  const bases = [
    process.env.LOCALAPPDATA,
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
  ].filter((base): base is string => Boolean(base));
  return bases.map((base) => path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
}

function abrirNavegador(url: string): void {
  const chrome = rutasDeChrome().find((ruta) => fs.existsSync(ruta));
  try {
    if (chrome) {
      spawn(chrome, ['--new-window', url], { detached: true, stdio: 'ignore' }).unref();
      console.log('Opening Chrome...');
      return;
    }
    const [cmd, args]: [string, string[]] =
      process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : process.platform === 'darwin'
          ? ['open', [url]]
          : ['xdg-open', [url]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
    console.log('Chrome was not found, opening the default browser instead.');
  } catch (err) {
    console.log(`Could not open the browser (${mensajeDeError(err)}). Open ${url} yourself.`);
  }
}

function puertoLibre(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

// Con un sitio por comando es normal tener dos dev abiertos a la vez,
// asi que el segundo se corre al siguiente puerto en vez de fallar.
async function elegirPuerto(desde: number): Promise<number> {
  for (let port = desde; port < desde + 10; port += 1) {
    if (await puertoLibre(port)) return port;
    console.log(`Port ${port} is busy.`);
  }
  throw new Error(`Ports ${desde}-${desde + 9} are all busy. Free one or pass --port.`);
}

export async function startDev(
  cfg: Config,
  folder: string,
  { open = true, port, proxy = true, upstream, endpoints }: DevOptions = {},
): Promise<DevServer> {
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
  const clients = new Set<ServerResponse>();
  // Los includes que no se bajaron con el sitio se avisan una sola vez,
  // no en cada recarga.
  const avisados = new Set<string>();

  // Las respuestas de los endpoints se guardan un minuto, igual que su propio
  // cache, para no pedirlas en cada recarga mientras editas el CSS.
  const cache = new Map<string, { at: number; cuerpo: string | null }>();
  const CACHE_TTL_MS = 60000;
  // Un endpoint que no contesta tambien se recuerda, un rato mas corto. Antes
  // solo se guardaban los aciertos, asi que los snippets que este sitio no
  // tiene se volvian a pedir por red en CADA render de la pagina.
  const CACHE_FALLO_TTL_MS = 10000;

  async function traerEndpoint(ruta: string): Promise<string | null> {
    if (!origenEndpoints) return null;
    const url = origenEndpoints + ruta;
    const guardado = cache.get(url);
    if (guardado) {
      const ttl = guardado.cuerpo === null ? CACHE_FALLO_TTL_MS : CACHE_TTL_MS;
      if (Date.now() - guardado.at < ttl) return guardado.cuerpo;
    }

    let cuerpo: string | null = null;
    try {
      const res = await fetch(url, {
        headers: { accept: '*/*', 'user-agent': 'sitesync-dev' },
      });
      cuerpo = res.ok ? await res.text() : null;
    } catch {
      cuerpo = null;
    }
    cache.set(url, { at: Date.now(), cuerpo });
    return cuerpo;
  }

  function broadcast(message: DevMessage): void {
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

  app.get('/__sitesync/client.js', (_req, reply) => {
    reply.type('text/javascript; charset=utf-8').send(CLIENT_SCRIPT);
  });

  // De aqui saca el cliente el HTML nuevo de la pagina que esta viendo, para
  // compararlo con el anterior y parchear solo lo que cambio. Va sin el script
  // inyectado: lo que se compara es lo que arma el servidor.
  app.get('/__sitesync/page', async (req, reply) => {
    const q = req.query as { ruta?: string };
    let file = path.join(siteDir, decodeURIComponent(q.ruta ?? '/'));
    if (!file.startsWith(siteDir)) return reply.code(403).send('Forbidden');
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      const dir = file;
      const encontrado = INDEX_FILES.find((name) => fs.existsSync(path.join(dir, name)));
      file = path.join(dir, encontrado ?? INDEX_FILES[0]!);
    }
    if (!PAGE_EXT.includes(path.extname(file).toLowerCase())) {
      return reply.code(404).type('text/plain; charset=utf-8').send('Not a page');
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return reply.code(404).type('text/plain; charset=utf-8').send('404 Not found');
    }
    return reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .send(await armarPagina(file));
  });

  // Arma la pagina local: resuelve los include y rellena los snippets. La usan
  // tanto la ruta normal como /__sitesync/page, de donde el cliente saca el HTML
  // nuevo para parcharlo en sitio sin recargar.
  async function armarPagina(file: string): Promise<string> {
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
    return armado;
  }

  // Sirve los archivos del sitio local
  async function serveFile(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.join(siteDir, urlPath);

    // Evita salir de la carpeta del sitio
    if (!file.startsWith(siteDir)) {
      return reply.code(403).send('Forbidden');
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      const dir = file;
      const encontrado = INDEX_FILES.find((name) => fs.existsSync(path.join(dir, name)));
      file = path.join(dir, encontrado ?? INDEX_FILES[0]!);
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
      const armado = await armarPagina(file);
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
    ignored: (p: string) =>
      TEMPORALES.test(p) ||
      p.split(/[\\/]/).some((seg) => cfg.ignore.includes(seg) || INTERNAL_FILES.includes(seg)),
  });

  // OneDrive vuelve a tocar el archivo despues de sincronizarlo, asi que el
  // mismo guardado llega dos veces. Se compara el contenido con el de la vez
  // anterior y se ignora lo que no cambio de verdad.
  const huellas = new Map<string, string>();

  // Un solo guardado dispara mas de un evento (los editores y OneDrive escriben
  // en dos pasos) y compilar tarda mas de un segundo: se agrupan los avisos y
  // nunca corre mas de una compilacion a la vez.
  let temporizador: NodeJS.Timeout | undefined;
  let compilando = false;
  let pendiente: string | null = null;

  async function compilarYAvisar(rel: string): Promise<void> {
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

  function pedirCompilacion(rel: string): void {
    // El aviso sale de inmediato, antes de compilar: asi se ve que el guardado
    // llego, aunque el CSS tarde un par de segundos en estar listo.
    broadcast({ type: 'building', file: rel });
    if (compilando) {
      pendiente = rel;
      return;
    }
    clearTimeout(temporizador);
    temporizador = setTimeout(() => void compilarYAvisar(rel), 50);
  }

  const onChange = (event: 'add' | 'change' | 'unlink') => async (file: string) => {
    const rel = path.relative(siteDir, file).split(path.sep).join('/');

    if (event === 'unlink') {
      huellas.delete(rel);
    } else {
      let huella: string;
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

    const ext = path.extname(rel).toLowerCase();
    if (event === 'change' && ext === '.css') {
      broadcast({ type: 'css', file: rel });
      return;
    }
    if (event !== 'unlink' && MEDIA_EXT.includes(ext)) {
      broadcast({ type: 'media', file: rel });
      return;
    }
    // Una pagina o un include se arman de nuevo en el servidor y el cliente
    // parchea solo lo que cambio. Si no puede, el propio cliente recarga.
    if (event !== 'unlink' && (PAGE_EXT.includes(ext) || ext === '.inc')) {
      broadcast({ type: 'html', file: rel });
      return;
    }
    broadcast({ type: 'reload', file: rel });
  };
  watcher.on('add', onChange('add'));
  watcher.on('change', onChange('change'));
  watcher.on('unlink', onChange('unlink'));

  // Mantiene viva la conexión a través de proxies o antivirus
  const ping = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n');
  }, 25000);

  // Desmonta todo lo que no termina solo. Sin salir del proceso: asi sirve
  // tanto para Ctrl+C como para cerrar el servidor desde una prueba.
  let desmontado = false;
  const desmontar = async (): Promise<void> => {
    if (desmontado) return;
    desmontado = true;

    process.off('SIGINT', alCortar);
    process.off('SIGTERM', alCortar);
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
        res.destroy();
      } catch {}
    }
    clients.clear();

    try {
      await watcher.close();
    } catch {}
    try {
      await app.close();
    } catch {}
  };

  let cerrando = false;
  const shutdown = async (): Promise<void> => {
    // Un segundo Ctrl+C no espera nada.
    if (cerrando) process.exit(0);
    cerrando = true;

    // Y si algo mas se queda colgado, nos vamos de todos modos.
    const plazo = setTimeout(() => process.exit(0), 1500);
    plazo.unref?.();

    await desmontar();
    process.exit(0);
  };
  const alCortar = (): void => void shutdown();
  process.on('SIGINT', alCortar);
  process.on('SIGTERM', alCortar);

  const elegido = await elegirPuerto(Number(port ?? cfg.devPort));
  await app.listen({ port: elegido, host: '127.0.0.1' });

  // El puerto que de verdad quedo escuchando, que con port=0 lo decide el
  // sistema: la URL tiene que ser esa, no la que se pidio.
  const direccion = app.server.address();
  const puerto = typeof direccion === 'object' && direccion !== null ? direccion.port : elegido;

  // 127.0.0.1 y no localhost a proposito: el servidor escucha solo en IPv4, y en
  // esta maquina localhost resuelve primero a ::1, que no contesta ni rechaza.
  // El cliente espera a que su temporizador se agote antes de reintentar por
  // IPv4: medido, 209 ms de castigo en CADA conexion nueva contra 0,9 ms asi.
  const url = `http://127.0.0.1:${puerto}`;
  console.log(`Serving ${siteDir}`);
  if (conLess) console.log('Styles come from less/custom.less, compiled on save');
  if (origen) console.log(`Anything not here is fetched from ${origen}`);
  if (origenEndpoints && origenEndpoints !== origen) {
    console.log(`Backend-only blocks come from ${origenEndpoints}`);
  }
  console.log(`Live at ${url}`);
  if (open) abrirNavegador(url);
  console.log('Edit the files in the local folder; changes appear without reloading. Ctrl+C to stop.');

  return { url, port: puerto, close: desmontar };
}
