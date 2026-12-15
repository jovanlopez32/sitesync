import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { renderAspPage } from '../src/asp.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

const temporales: string[] = [];
function sitio(): string {
  const dir = carpetaTemporal('asp');
  temporales.push(dir);
  return dir;
}
after(() => temporales.forEach(borrar));

describe('includes de Classic ASP', () => {
  it('resuelve file= relativo a la pagina que lo incluye', async () => {
    const dir = sitio();
    escribir(dir, 'includes/cabecera.inc', '<head><link href="/styles/styles.css"></head>');
    const page = escribir(dir, 'index.asp', '<!--#include file="includes/cabecera.inc"--><body>x</body>');

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /<link href="\/styles\/styles\.css">/);
    assert.deepEqual(r.resueltos, ['includes/cabecera.inc']);
    assert.deepEqual(r.faltantes, []);
  });

  it('resuelve virtual="/..." desde la raiz del sitio, no desde la pagina', async () => {
    const dir = sitio();
    escribir(dir, 'includes/pie.inc', '<footer>pie</footer>');
    const page = escribir(dir, 'sub/pagina.asp', '<!--#include virtual="/includes/pie.inc"-->');

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /<footer>pie<\/footer>/);
    assert.deepEqual(r.resueltos, ['/includes/pie.inc']);
  });

  it('resuelve includes anidados', async () => {
    const dir = sitio();
    escribir(dir, 'c.inc', 'FONDO');
    escribir(dir, 'b.inc', '<!--#include file="c.inc"-->');
    const page = escribir(dir, 'a.asp', '<!--#include file="b.inc"-->');

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /FONDO/);
    assert.equal(r.resueltos.length, 2);
  });

  it('anota lo que no se bajo con el sitio y sigue armando la pagina', async () => {
    const dir = sitio();
    const page = escribir(
      dir,
      'index.asp',
      '<!--#include virtual="/src/shared-stdlib.asp"--><body>sigue aqui</body>',
    );

    const r = await renderAspPage(page, dir);
    assert.deepEqual(r.faltantes, ['/src/shared-stdlib.asp']);
    assert.match(r.html, /sigue aqui/, 'la pagina no se cae por un include que falta');
    assert.match(r.html, /not downloaded with the site/);
  });

  it('no deja salir de la carpeta del sitio', async () => {
    const dir = sitio();
    escribir(dir, '../secreto.inc', 'NO DEBE APARECER');
    const page = escribir(dir, 'index.asp', '<!--#include file="../secreto.inc"-->');

    const r = await renderAspPage(page, dir);
    assert.doesNotMatch(r.html, /NO DEBE APARECER/);
    assert.match(r.html, /outside the site folder/);
    assert.deepEqual(r.faltantes, ['../secreto.inc']);
  });

  it('corta un include circular en vez de colgarse', async () => {
    const dir = sitio();
    escribir(dir, 'b.inc', '<!--#include file="a.asp"-->');
    const page = escribir(dir, 'a.asp', 'INICIO<!--#include file="b.inc"-->');

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /circular include/);
    assert.match(r.html, /INICIO/);
  });

  it('acepta las variantes de escritura que aparecen en los sitios reales', async () => {
    const dir = sitio();
    escribir(dir, 'x.inc', 'AQUI');
    const page = escribir(
      dir,
      'index.asp',
      `<!--#include file="x.inc"-->
       <!--  #include   FILE = 'x.inc'  -->
       <!--#INCLUDE VIRTUAL="/x.inc"-->`,
    );

    const r = await renderAspPage(page, dir);
    assert.equal(r.resueltos.length, 3, 'las tres formas se resuelven');
    assert.equal(r.html.match(/AQUI/g)?.length, 3);
  });
});

describe('codigo ASP', () => {
  it('se quita, porque aqui no se ejecuta', async () => {
    const dir = sitio();
    const page = escribir(dir, 'index.asp', '<p>antes<% Response.Write("hola") %>despues</p>');

    const r = await renderAspPage(page, dir);
    assert.doesNotMatch(r.html, /Response\.Write/);
    assert.match(r.html, /<p>antesdespues<\/p>/);
  });

  it('se quita tambien cuando abarca varias lineas', async () => {
    const dir = sitio();
    const page = escribir(dir, 'index.asp', '<p><%\n  dim x\n  x = 1\n%></p>');

    const r = await renderAspPage(page, dir);
    assert.doesNotMatch(r.html, /dim x/);
  });

  it('borra el atributo que queda vacio, que si no da un 400', async () => {
    const dir = sitio();
    const page = escribir(
      dir,
      'index.asp',
      '<img src="<%=TXT_DEALERSHIP_LOGO%>"><a href="<%=URL%>">x</a>',
    );

    const r = await renderAspPage(page, dir);
    assert.doesNotMatch(r.html, /src=""/);
    assert.doesNotMatch(r.html, /href=""/);
  });
});

describe('andamiaje del viewport', () => {
  it('se inyecta despues de <body>, porque de ahi lee el carrusel', async () => {
    const dir = sitio();
    const page = escribir(dir, 'index.asp', '<html><body class="x">contenido</body></html>');

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /<body class="x">\s*<div class="dvSIZECONTROL">/);
    for (const bp of ['xs', 'sm', 'md', 'lg', 'xl']) {
      assert.match(r.html, new RegExp(`device-${bp} visible-${bp}`), `falta el breakpoint ${bp}`);
    }
  });

  it('no se duplica si el sitio ya lo trae', async () => {
    const dir = sitio();
    const page = escribir(dir, 'index.asp', '<body><div class="dvSIZECONTROL"></div></body>');

    const r = await renderAspPage(page, dir);
    assert.equal(r.html.match(/dvSIZECONTROL/g)?.length, 1);
  });

  it('el data-sizecontrolelement del carrusel no cuenta como andamiaje', async () => {
    const dir = sitio();
    const page = escribir(
      dir,
      'index.asp',
      '<body><div data-sizecontrolelement="body > .dvSIZECONTROL"></div></body>',
    );

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /<div class="dvSIZECONTROL">/, 'hace falta el div de verdad');
  });

  it('cae a </head> cuando no hay <body>', async () => {
    const dir = sitio();
    const page = escribir(dir, 'fragmento.asp', '<head><title>x</title></head>');

    const r = await renderAspPage(page, dir);
    assert.match(r.html, /<\/head>\s*<div class="dvSIZECONTROL">/);
  });
});

describe('una pagina que no se puede leer', () => {
  it('se reporta sin tumbar el servidor', async () => {
    const dir = sitio();
    const r = await renderAspPage(path.join(dir, 'no-existe.asp'), dir);
    assert.deepEqual(r.faltantes, ['no-existe.asp']);
    assert.match(r.html, /could not read/);
  });
});
