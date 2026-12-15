import fs from 'node:fs';
import path from 'node:path';
import { aplicarShims } from './shims.ts';
import type { EndpointOptions, PageReport } from './types.ts';

// Classic ASP arma la pagina con includes: el <head> (y con el, el <link> del
// CSS) no esta en index.asp sino en includes/stdHeaderStart.inc. Si no se
// resuelven, el navegador recibe un archivo sin <head> y sin una sola hoja de
// estilo, y la pagina sale en Times New Roman.
const INCLUDE_RE = /<!--\s*#include\s+(file|virtual)\s*=\s*["']([^"']+)["']\s*-->/gi;

// Suficiente para cualquier sitio real; evita colgarse si hay un ciclo raro.
const MAX_DEPTH = 15;

export type RenderedPage = { html: string } & PageReport;

// Donde vive cada include:
//   file="x"      -> relativo al archivo que lo incluye
//   virtual="/x"  -> relativo a la raiz del sitio
function destinoDe(tipo: string, ruta: string, file: string, siteDir: string): string {
  const esVirtualAbsoluto = tipo.toLowerCase() === 'virtual' && /^[\\/]/.test(ruta);
  return esVirtualAbsoluto
    ? path.join(siteDir, ruta)
    : path.resolve(path.dirname(file), ruta);
}

function resolver(
  file: string,
  siteDir: string,
  informe: PageReport,
  depth: number,
  pila: string[],
): string {
  let html: string;
  try {
    html = fs.readFileSync(file, 'utf8');
  } catch {
    informe.faltantes.push(path.relative(siteDir, file));
    return `<!-- sitesync: could not read ${path.relative(siteDir, file)} -->`;
  }

  if (depth >= MAX_DEPTH) return html;

  return html.replace(INCLUDE_RE, (_match, tipo: string, ruta: string) => {
    const destino = destinoDe(tipo, ruta, file, siteDir);

    // Nunca salir de la carpeta del sitio
    if (!destino.startsWith(siteDir)) {
      informe.faltantes.push(ruta);
      return `<!-- sitesync: outside the site folder: ${ruta} -->`;
    }
    if (pila.includes(destino)) {
      return `<!-- sitesync: circular include: ${ruta} -->`;
    }
    // Muchos includes apuntan a /src/..., que vive en la raiz del servidor y
    // no se baja con el sitio. Se anotan y la pagina se sigue armando: son
    // librerias de datos, no HTML.
    if (!fs.existsSync(destino) || !fs.statSync(destino).isFile()) {
      informe.faltantes.push(ruta);
      return `<!-- sitesync: not downloaded with the site: ${ruta} -->`;
    }

    informe.resueltos.push(ruta);
    return resolver(destino, siteDir, informe, depth + 1, [...pila, destino]);
  });
}

// El codigo ASP no se ejecuta aqui. Dejarlo tal cual lo imprime en la pagina
// y rompe atributos: src="<%=TXT_DEALERSHIP_LOGO%>" termina en un 400.
function quitarAsp(html: string): string {
  return html
    .replace(/<%[\s\S]*?%>/g, '')
    .replace(/\s(src|href)=(""|'')/gi, '');
}

// La plataforma mide el viewport con unos div vacios que emiten los includes
// globales de /src, que no se bajan con el sitio. Bootstrap los muestra u
// oculta por breakpoint, y de ahi leen DSCarousel y el isBreakpoint() del
// header cuantas tarjetas caben. Sin ellos el carrusel arma slides de una.
const ANDAMIAJE = [
  '<div class="dvSIZECONTROL"></div>',
  '<div class="device-xs visible-xs"></div>',
  '<div class="device-sm visible-sm"></div>',
  '<div class="device-md visible-md"></div>',
  '<div class="device-lg visible-lg"></div>',
  '<div class="device-xl visible-xl"></div>',
].join('\n');

function agregarAndamiaje(html: string): string {
  // Ojo: el propio carrusel lleva data-sizecontrolelement="body > .dvSIZECONTROL",
  // asi que hay que buscar el div de verdad, no la cadena suelta.
  if (/class="[^"]*dvSIZECONTROL/.test(html)) return html;

  const body = html.match(/<body[^>]*>/i);
  if (body?.index !== undefined) {
    const corte = body.index + body[0].length;
    return html.slice(0, corte) + '\n' + ANDAMIAJE + html.slice(corte);
  }
  const head = html.match(/<\/head>/i);
  if (head?.index !== undefined) {
    const corte = head.index + head[0].length;
    return html.slice(0, corte) + '\n' + ANDAMIAJE + html.slice(corte);
  }
  return ANDAMIAJE + '\n' + html;
}

// Devuelve el HTML ya armado, mas que se resolvio y que falto.
export async function renderAspPage(
  file: string,
  siteDir: string,
  endpoints: EndpointOptions = {},
): Promise<RenderedPage> {
  const informe: PageReport = {
    resueltos: [],
    faltantes: [],
    snippets: [],
    snippetsFallidos: [],
    featured: 0,
    featuredError: '',
    slideshow: 0,
    slideshowError: '',
  };
  const armado = resolver(file, siteDir, informe, 0, [file]);
  const conDatos = await aplicarShims(armado, endpoints, informe);
  return { html: agregarAndamiaje(quitarAsp(conDatos)), ...informe };
}
