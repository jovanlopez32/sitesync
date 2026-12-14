import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { watch } from 'chokidar';
import { siteDirFor } from './config.js';
import { INTERNAL_FILES } from './manifest.js';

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
  es.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'css') {
      document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
        const url = new URL(link.href);
        url.searchParams.set('_sync', Date.now());
        link.href = url.toString();
      });
    } else {
      location.reload();
    }
  };
})();`;

export async function startDev(cfg, folder) {
  const siteDir = siteDirFor(cfg, folder);
  if (!fs.existsSync(siteDir)) {
    throw new Error(`${siteDir} does not exist. Run this first: node src/cli.js init ${folder}`);
  }

  const app = Fastify({ logger: false });
  const clients = new Set();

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
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || INTERNAL_FILES.includes(path.basename(file))) {
      return reply.code(404).type('text/plain; charset=utf-8').send('404 Not found');
    }

    const ext = path.extname(file).toLowerCase();
    const esPagina = PAGE_EXT.includes(ext);
    const type = esPagina ? 'text/html; charset=utf-8' : (MIME[ext] ?? 'application/octet-stream');

    if (esPagina) {
      let html = fs.readFileSync(file, 'utf8');
      const tag = '<script src="/__sitesync/client.js"></script>';
      const idx = html.toLowerCase().lastIndexOf('</body>');
      html = idx === -1 ? html + tag : html.slice(0, idx) + tag + html.slice(idx);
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

  const onChange = (event) => (file) => {
    const rel = path.relative(siteDir, file).split(path.sep).join('/');
    console.log(`[${event}] ${rel}`);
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

  const shutdown = async () => {
    clearInterval(ping);
    await watcher.close();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: cfg.devPort, host: '127.0.0.1' });
  console.log(`Site "${folder}" is live at http://localhost:${cfg.devPort}`);
  console.log('Edit the files in the local folder; the browser refreshes itself. Ctrl+C to stop.');
}
