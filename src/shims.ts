import { mensajeDeError } from './errors.ts';
import type {
  EndpointOptions,
  FeaturedUnit,
  FetchEndpoint,
  InventoryResponse,
  PageReport,
} from './types.ts';

// Hay llamadas en la pagina que son puro backend: solo el servidor sabe
// responderlas porque leen la base de datos. Pero fedtraining1 publica
// endpoints con esos mismos datos, asi que cada shim traduce una llamada a su
// endpoint y arma el markup que el CSS del sitio ya sabe estilizar.
//
// El markup no es inventado: es el que RenderFeatured genera en el sitio
// publicado, clase por clase, para que se vea igual sin tocar el CSS.

// Bloque ASP completo que contiene una llamada, sin pasarse del primer %>
function bloqueCon(nombre: string): RegExp {
  return new RegExp(`<%(?:(?!%>)[\\s\\S])*?${nombre}(?:(?!%>)[\\s\\S])*?%>`, 'gi');
}

const TXT_RETRIEVER_RE = /<%\s*=\s*txtRetriever\s*\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\)\s*%>/gi;
const SLIDESHOW_RE = bloqueCon('GetSlideShowResponsive');
const SLIDESHOW_NAME_RE = /GetSlideShowResponsive\s*\(\s*"([^"]*)"/i;
const SLIDESHOW_POR_DEFECTO = 'Promo-SlideShow';
const FEATURED_RE = bloqueCon('RenderFeatured');

// RenderFeatured(oPromos, "invFeaturedElement"): el segundo argumento es el id
// del carrusel, y el CSS y el JS de la plataforma cuelgan de el.
const FEATURED_ID_RE = /RenderFeatured\s*\(\s*[^,]*,\s*"([^"]*)"/i;

// El servidor manda 12 unidades repartidas en slides de 4
const UNIDADES_POR_DEFECTO = 12;
const TARJETAS_POR_SLIDE = 4;

// Los fragmentos vienen con rutas relativas (/images/slideshow/...). Si los
// datos salen de OTRO sitio, esas rutas aqui no existen: hay que apuntarlas a
// donde si estan. Cuando el origen es el mismo sitio no se tocan, para que tus
// imagenes locales sigan mandando.
function absolutizar(html: string, base: string): string {
  if (!base) return html;
  return html
    .replace(/\s(src|data-src|poster)="\/(?!\/)/gi, (_match, attr: string) => ` ${attr}="${base}/`)
    .replace(/url\(\s*(['"]?)\/(?!\/)/gi, (_match, comilla: string) => `url(${comilla}${base}/`);
}

function escapar(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function atributo(clase: string, etiqueta: string, valor: unknown): string {
  return `<li class="featuredVehicleAttr ${clase}"><label>${etiqueta}</label><span class="value">${escapar(valor)}</span></li>`;
}

function tarjeta(unidad: FeaturedUnit): string {
  // Cuando no hay precio, el sitio real escribe "Click for Quote!"
  const precio =
    unidad.priceText ||
    (unidad.price ? `$${Number(unidad.price).toLocaleString('en-US')}` : 'Click for Quote!');

  return (
    `<li class="featuredVehicle  thumb-0 fb-1 cb-0 cl-False stockimg"` +
    ` data-unitid="${escapar(unidad.id)}" data-istrim="${escapar(unidad.isTrimImage)}"` +
    ` data-msrp="${escapar(unidad.msrp)}">\n` +
    `<a class="featured-content" href="${escapar(unidad.url || '#')}">\n` +
    `<div class="vehicle-container">\n` +
    `<div class="image-container"><div role="img" class="image-container-image"` +
    ` style="background-image:url(${escapar(unidad.image)});"></div></div>\n` +
    `<div class="data"><ul>` +
    [
      atributo('price_text', 'Price', precio),
      atributo('condition', 'Condition', unidad.condition),
      atributo('year', 'Year', unidad.year),
      atributo('manuf', 'Make', unidad.make),
      atributo('model', 'Model', unidad.model),
      atributo('vehtypename', 'Type', unidad.type),
      atributo('bodysubtype', 'Class', unidad.class),
      atributo('notes', 'Notes', unidad.notes),
      atributo('mileage', 'Mileage', unidad.mileage),
    ].join('\n') +
    `</ul></div>\n</div>\n` +
    `<div class="vehicle-title"><h3>` +
    `<span class="year">${escapar(unidad.year)}</span>` +
    `<span class="manuf">${escapar(unidad.make)}</span>` +
    `<span class="model">${escapar(unidad.model)}</span>` +
    `</h3></div>\n</a>\n</li>`
  );
}

// Las tarjetas solas salen a todo lo ancho: el ancho se lo da el carrusel.
// Esta es la misma estructura que arma RenderFeatured en el servidor.
function carrusel(unidades: FeaturedUnit[], id: string, origen: string): string {
  const slides: string[] = [];
  for (let i = 0; i < unidades.length; i += TARJETAS_POR_SLIDE) {
    const grupo = unidades.slice(i, i + TARJETAS_POR_SLIDE);
    const activo = slides.length === 0 ? ' active' : '';
    slides.push(
      `<div class="item${activo}" data-slide-number="${slides.length}"><ul>\n` +
        `${grupo.map(tarjeta).join('\n')}\n</ul></div>`,
    );
  }

  const control = (lado: string, slide: string, etiqueta: string, icono: string): string =>
    `<a href="#${escapar(id)}" class="${lado} carousel-control" data-slide="${slide}"` +
    ` aria-label="${etiqueta}" role="button"><span class="fa fa-caret-${icono}"></span></a>`;

  return (
    `<!-- sitesync: featured inventory from ${origen}/inventory-json.asp -->\n` +
    `<div id="${escapar(id)}" class="carousel  slide   carousel-promo " data-interval="5000"` +
    ` data-sizecontrolelement="body > .dvSIZECONTROL">\n` +
    `<div class="carousel-inner">\n${slides.join('\n')}\n</div>\n` +
    `<div class="carousel-nav">` +
    control('left', 'prev', 'Previous', 'left') +
    control('right', 'next', 'Next', 'right') +
    `</div>\n</div>`
  );
}

// Los textos del CMS: <%=txtRetriever("pagina","clave")%> -> snippet-html.asp
// El slideshow: GetSlideShowResponsive("Promo-SlideShow") -> slideshow-html.asp
async function rellenarSlideshow(
  html: string,
  fetchEndpoint: FetchEndpoint,
  base: string,
  informe: PageReport,
): Promise<string> {
  const bloques = html.match(SLIDESHOW_RE);
  if (!bloques) return html;

  const nombres = bloques.map(
    (bloque) => bloque.match(SLIDESHOW_NAME_RE)?.[1] || SLIDESHOW_POR_DEFECTO,
  );
  const traidos = await Promise.all(
    nombres.map((name) =>
      fetchEndpoint(`/slideshow-html.asp?${new URLSearchParams({ name })}`).catch(() => null),
    ),
  );

  let i = 0;
  return html.replace(SLIDESHOW_RE, (bloque) => {
    const fragmento = traidos[i];
    const name = nombres[i];
    i += 1;
    if (fragmento == null || fragmento.trimStart().startsWith('{')) {
      informe.slideshowError = `${name}: the endpoint did not return the slideshow`;
      return bloque;
    }
    informe.slideshow += 1;
    return absolutizar(fragmento, base);
  });
}

async function rellenarSnippets(
  html: string,
  fetchEndpoint: FetchEndpoint,
  base: string,
  informe: PageReport,
): Promise<string> {
  const pedidos: Array<{ page: string; key: string }> = [];
  html.replace(TXT_RETRIEVER_RE, (match, page: string, key: string) => {
    pedidos.push({ page, key });
    return match;
  });
  if (pedidos.length === 0) return html;

  const traidos = await Promise.all(
    pedidos.map(({ page, key }) =>
      fetchEndpoint(`/snippet-html.asp?${new URLSearchParams({ page, key })}`).catch(() => null),
    ),
  );

  let i = 0;
  // Si alguno no llega se deja la llamada tal cual y la quita quitarAsp():
  // mejor un hueco que una pagina a medio armar.
  return html.replace(TXT_RETRIEVER_RE, (match, page: string, key: string) => {
    const fragmento = traidos[i];
    i += 1;
    if (fragmento == null) {
      informe.snippetsFallidos.push(`${page}/${key}`);
      return match;
    }
    informe.snippets.push(`${page}/${key}`);
    return absolutizar(fragmento, base);
  });
}

// El inventario destacado: RenderFeatured(...) -> inventory-json.asp
async function rellenarDestacados(
  html: string,
  fetchEndpoint: FetchEndpoint,
  origen: string,
  informe: PageReport,
): Promise<string> {
  const bloques = html.match(FEATURED_RE);
  if (!bloques) return html;

  let cuerpo: string | null = null;
  try {
    cuerpo = await fetchEndpoint(`/inventory-json.asp?limit=${UNIDADES_POR_DEFECTO}`);
  } catch {
    cuerpo = null;
  }

  let unidades: FeaturedUnit[] | null = null;
  if (cuerpo) {
    try {
      const datos = JSON.parse(cuerpo) as InventoryResponse | null;
      if (datos && datos.ok && Array.isArray(datos.units)) unidades = datos.units;
      else informe.featuredError = datos?.error ?? 'the endpoint did not return units';
    } catch (err) {
      informe.featuredError = `the endpoint did not return JSON (${mensajeDeError(err)})`;
    }
  } else {
    informe.featuredError = 'the endpoint did not answer';
  }

  if (!unidades) return html;

  const listas = unidades;
  informe.featured = listas.length * bloques.length;
  return html.replace(FEATURED_RE, (bloque) => {
    const id = bloque.match(FEATURED_ID_RE)?.[1] || 'invFeaturedElement';
    return carrusel(listas, id, origen);
  });
}

function conMemoria(fetchEndpoint: FetchEndpoint): FetchEndpoint {
  const enVuelo = new Map<string, Promise<string | null>>();
  return (ruta) => {
    const guardado = enVuelo.get(ruta);
    if (guardado) return guardado;
    const promesa = fetchEndpoint(ruta);
    enVuelo.set(ruta, promesa);
    return promesa;
  };
}

// Las tres fases corren una tras otra porque cada una reescribe sobre lo que
// dejo la anterior. Pero lo que PIDEN no depende del orden: esto dispara todos
// los pedidos de golpe para que el cache este caliente cuando les toque, en vez
// de esperar tres rondas de red en fila.
function adelantarPedidos(html: string, fetchEndpoint: FetchEndpoint): void {
  const rutas: string[] = [];

  for (const [, page, key] of html.matchAll(TXT_RETRIEVER_RE)) {
    rutas.push(`/snippet-html.asp?${new URLSearchParams({ page: page ?? '', key: key ?? '' })}`);
  }
  for (const bloque of html.match(SLIDESHOW_RE) ?? []) {
    const name = bloque.match(SLIDESHOW_NAME_RE)?.[1] || SLIDESHOW_POR_DEFECTO;
    rutas.push(`/slideshow-html.asp?${new URLSearchParams({ name })}`);
  }
  if (html.match(FEATURED_RE)) {
    rutas.push(`/inventory-json.asp?limit=${UNIDADES_POR_DEFECTO}`);
  }

  // A proposito no se esperan: solo se dejan corriendo.
  for (const ruta of rutas) void fetchEndpoint(ruta).catch(() => null);
}

export async function aplicarShims(
  html: string,
  { fetchEndpoint, origen, origenSitio }: EndpointOptions = {},
  informe: PageReport,
): Promise<string> {
  if (!fetchEndpoint) return html;

  const traer = conMemoria(fetchEndpoint);
  adelantarPedidos(html, traer);

  // Solo hay que reescribir rutas si los datos vienen de otro sitio
  const base = origen && origen !== origenSitio ? origen : '';

  let salida = await rellenarSnippets(html, traer, base, informe);
  salida = await rellenarSlideshow(salida, traer, base, informe);
  salida = await rellenarDestacados(salida, traer, origen ?? '', informe);
  return salida;
}
