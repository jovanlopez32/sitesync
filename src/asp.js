import fs from 'node:fs';
import path from 'node:path';

// Classic ASP arma la pagina con includes: el <head> (y con el, el <link> del
// CSS) no esta en index.asp sino en includes/stdHeaderStart.inc. Si no se
// resuelven, el navegador recibe un archivo sin <head> y sin una sola hoja de
// estilo, y la pagina sale en Times New Roman.
const INCLUDE_RE = /<!--\s*#include\s+(file|virtual)\s*=\s*["']([^"']+)["']\s*-->/gi;

// Suficiente para cualquier sitio real; evita colgarse si hay un ciclo raro.
const MAX_DEPTH = 15;

// Donde vive cada include:
//   file="x"      -> relativo al archivo que lo incluye
//   virtual="/x"  -> relativo a la raiz del sitio
function destinoDe(tipo, ruta, file, siteDir) {
  const esVirtualAbsoluto = tipo.toLowerCase() === 'virtual' && /^[\\/]/.test(ruta);
  return esVirtualAbsoluto
    ? path.join(siteDir, ruta)
    : path.resolve(path.dirname(file), ruta);
}

function resolver(file, siteDir, informe, depth, pila) {
  let html;
  try {
    html = fs.readFileSync(file, 'utf8');
  } catch (err) {
    informe.faltantes.push(path.relative(siteDir, file));
    return `<!-- sitesync: could not read ${path.relative(siteDir, file)} -->`;
  }

  if (depth >= MAX_DEPTH) return html;

  return html.replace(INCLUDE_RE, (match, tipo, ruta) => {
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

// Los bloques de texto del CMS se piden con txtRetriever("pagina","clave"), que
// aqui no se puede ejecutar. El sitio publica snippet-html.asp justo para eso:
// devuelve ese mismo fragmento ya armado, asi que se pide y se pega en su lugar.
const TXT_RETRIEVER_RE = /<%\s*=\s*txtRetriever\s*\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\)\s*%>/gi;

async function rellenarSnippets(html, fetchSnippet, informe) {
  if (!fetchSnippet) return html;

  const pedidos = [];
  html.replace(TXT_RETRIEVER_RE, (match, page, key) => {
    pedidos.push({ page, key });
    return match;
  });
  if (pedidos.length === 0) return html;

  const traidos = await Promise.all(
    pedidos.map(({ page, key }) =>
      Promise.resolve(fetchSnippet(new URLSearchParams({ page, key }).toString())).catch(() => null),
    ),
  );

  let i = 0;
  // Si alguno no llega, se deja la llamada tal cual y la quita quitarAsp():
  // mejor un hueco que una pagina a medio armar.
  return html.replace(TXT_RETRIEVER_RE, (match, page, key) => {
    const fragmento = traidos[i];
    i += 1;
    if (fragmento == null) {
      informe.snippetsFallidos.push(`${page}/${key}`);
      return match;
    }
    informe.snippets.push(`${page}/${key}`);
    return fragmento;
  });
}

// El codigo ASP no se ejecuta aqui. Dejarlo tal cual lo imprime en la pagina
// y rompe atributos: src="<%=TXT_DEALERSHIP_LOGO%>" termina en un 400.
function quitarAsp(html) {
  return html
    .replace(/<%[\s\S]*?%>/g, '')
    .replace(/\s(src|href)=(""|'')/gi, '');
}

// Devuelve el HTML ya armado, mas que se resolvio y que falto.
export async function renderAspPage(file, siteDir, { fetchSnippet } = {}) {
  const informe = { resueltos: [], faltantes: [], snippets: [], snippetsFallidos: [] };
  const armado = resolver(file, siteDir, informe, 0, [file]);
  const conSnippets = await rellenarSnippets(armado, fetchSnippet, informe);
  return { html: quitarAsp(conSnippets), ...informe };
}
