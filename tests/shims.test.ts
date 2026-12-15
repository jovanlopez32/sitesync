import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { aplicarShims } from '../src/shims.ts';
import type { FeaturedUnit, PageReport } from '../src/types.ts';

function informeVacio(): PageReport {
  return {
    resueltos: [],
    faltantes: [],
    snippets: [],
    snippetsFallidos: [],
    featured: 0,
    featuredError: '',
    slideshow: 0,
    slideshowError: '',
  };
}

// Un endpoint falso: devuelve lo que diga la tabla, y anota que se le pidio.
function endpointFalso(respuestas: Record<string, string | null>) {
  const pedidos: string[] = [];
  const fetchEndpoint = async (ruta: string): Promise<string | null> => {
    pedidos.push(ruta);
    for (const [patron, cuerpo] of Object.entries(respuestas)) {
      if (ruta.startsWith(patron)) return cuerpo;
    }
    return null;
  };
  return { fetchEndpoint, pedidos };
}

const UNIDAD: FeaturedUnit = {
  id: 42,
  url: '/inventory/42',
  image: '/images/unidad.jpg',
  price: 12995,
  condition: 'New',
  year: 2024,
  make: 'Yamaha',
  model: 'MT-07',
  type: 'Motorcycle',
  class: 'Sport',
  mileage: 0,
};

describe('sin endpoints configurados', () => {
  it('el HTML se devuelve tal cual', async () => {
    const html = '<p><%=txtRetriever("home","intro")%></p>';
    assert.equal(await aplicarShims(html, {}, informeVacio()), html);
  });
});

describe('txtRetriever -> snippet-html.asp', () => {
  it('cambia la llamada por el fragmento y anota cual se trajo', async () => {
    const { fetchEndpoint, pedidos } = endpointFalso({
      '/snippet-html.asp': '<h1>Bienvenido</h1>',
    });
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<div><%=txtRetriever("home","intro")%></div>',
      { fetchEndpoint, origen: 'https://a.test', origenSitio: 'https://a.test' },
      informe,
    );

    assert.equal(salida, '<div><h1>Bienvenido</h1></div>');
    assert.deepEqual(informe.snippets, ['home/intro']);
    assert.match(pedidos[0]!, /page=home&key=intro/);
  });

  it('cuando el endpoint no contesta deja la llamada, que luego quita quitarAsp', async () => {
    const { fetchEndpoint } = endpointFalso({});
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<div><%=txtRetriever("home","intro")%></div>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.match(salida, /txtRetriever/);
    assert.deepEqual(informe.snippetsFallidos, ['home/intro']);
    assert.deepEqual(informe.snippets, []);
  });

  it('resuelve varias llamadas en la misma pagina, cada una con su clave', async () => {
    const pedidos: string[] = [];
    const fetchEndpoint = async (ruta: string): Promise<string> => {
      pedidos.push(ruta);
      return `[${new URL('http://x' + ruta).searchParams.get('key')}]`;
    };
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<%=txtRetriever("home","uno")%> y <%=txtRetriever("home","dos")%>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.equal(salida, '[uno] y [dos]');
    assert.deepEqual(informe.snippets, ['home/uno', 'home/dos']);
    assert.equal(pedidos.length, 2, 'cada ruta se pide una sola vez por render');
  });
});

describe('un pedido por ruta', () => {
  it('la misma llamada repetida en la pagina se pide una vez', async () => {
    const pedidos: string[] = [];
    const fetchEndpoint = async (ruta: string): Promise<string> => {
      pedidos.push(ruta);
      return '<span>X</span>';
    };

    const salida = await aplicarShims(
      '<%=txtRetriever("home","intro")%> y otra vez <%=txtRetriever("home","intro")%>',
      { fetchEndpoint, origen: 'https://a.test' },
      informeVacio(),
    );

    assert.equal(salida, '<span>X</span> y otra vez <span>X</span>');
    assert.equal(pedidos.length, 1, 'dos apariciones, un solo pedido de red');
  });
});

describe('rutas de los fragmentos', () => {
  it('se apuntan al sitio de los datos cuando vienen de otro sitio', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/snippet-html.asp': '<img src="/images/a.jpg"><div style="background:url(/images/b.jpg)">',
    });

    const salida = await aplicarShims(
      '<%=txtRetriever("home","x")%>',
      {
        fetchEndpoint,
        origen: 'https://fedtraining1.test',
        origenSitio: 'https://fedtraining4.test',
      },
      informeVacio(),
    );

    assert.match(salida, /src="https:\/\/fedtraining1\.test\/images\/a\.jpg"/);
    assert.match(salida, /url\(https:\/\/fedtraining1\.test\/images\/b\.jpg\)/);
  });

  it('no se tocan cuando los datos salen del mismo sitio, para que mande lo local', async () => {
    const { fetchEndpoint } = endpointFalso({ '/snippet-html.asp': '<img src="/images/a.jpg">' });

    const salida = await aplicarShims(
      '<%=txtRetriever("home","x")%>',
      { fetchEndpoint, origen: 'https://mismo.test', origenSitio: 'https://mismo.test' },
      informeVacio(),
    );

    assert.match(salida, /src="\/images\/a\.jpg"/);
  });

  it('no toca las rutas absolutas ni las de protocolo relativo', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/snippet-html.asp': '<img src="https://cdn.test/a.jpg"><img src="//cdn.test/b.jpg">',
    });

    const salida = await aplicarShims(
      '<%=txtRetriever("home","x")%>',
      { fetchEndpoint, origen: 'https://a.test', origenSitio: 'https://b.test' },
      informeVacio(),
    );

    assert.match(salida, /src="https:\/\/cdn\.test\/a\.jpg"/);
    assert.match(salida, /src="\/\/cdn\.test\/b\.jpg"/);
  });
});

describe('GetSlideShowResponsive -> slideshow-html.asp', () => {
  it('cambia el bloque entero por el markup del slideshow', async () => {
    const { fetchEndpoint, pedidos } = endpointFalso({
      '/slideshow-html.asp': '<div class="slideshow">fotos</div>',
    });
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<div><% Call GetSlideShowResponsive("Promo-SlideShow", 1) %></div>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.equal(salida, '<div><div class="slideshow">fotos</div></div>');
    assert.equal(informe.slideshow, 1);
    assert.match(pedidos[0]!, /name=Promo-SlideShow/);
  });

  it('un JSON de error no se mete en la pagina: se reporta', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/slideshow-html.asp': '{"ok":false,"error":"no existe"}',
    });
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<% Call GetSlideShowResponsive("Promo-SlideShow") %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.match(salida, /GetSlideShowResponsive/, 'se deja el bloque como estaba');
    assert.match(informe.slideshowError, /Promo-SlideShow/);
    assert.equal(informe.slideshow, 0);
  });

  it('el bloque ASP no se come lo que viene despues del primer %>', async () => {
    const { fetchEndpoint } = endpointFalso({ '/slideshow-html.asp': 'SLIDES' });

    const salida = await aplicarShims(
      '<% GetSlideShowResponsive("X") %>DESPUES<% otraCosa %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informeVacio(),
    );

    assert.match(salida, /SLIDESDESPUES/);
    assert.match(salida, /otraCosa/, 'el segundo bloque ASP sigue intacto');
  });
});

describe('RenderFeatured -> inventory-json.asp', () => {
  const respuesta = (units: FeaturedUnit[]) => JSON.stringify({ ok: true, units });

  it('arma el carrusel con el id que pide la llamada', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/inventory-json.asp': respuesta([UNIDAD]),
    });
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<% RenderFeatured oPromos, "invFeaturedElement" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.match(salida, /id="invFeaturedElement"/);
    assert.match(salida, /class="carousel  slide   carousel-promo "/);
    assert.match(salida, /data-sizecontrolelement="body > \.dvSIZECONTROL"/);
    assert.equal(informe.featured, 1);
  });

  it('reparte las unidades en slides de 4, con la primera activa', async () => {
    const unidades = Array.from({ length: 9 }, (_, i) => ({ ...UNIDAD, id: i }));
    const { fetchEndpoint } = endpointFalso({ '/inventory-json.asp': respuesta(unidades) });

    const salida = await aplicarShims(
      '<% RenderFeatured oPromos, "x" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informeVacio(),
    );

    assert.equal(salida.match(/class="item/g)?.length, 3, '9 unidades = 3 slides');
    assert.equal(salida.match(/class="item active"/g)?.length, 1);
    assert.equal(salida.match(/class="featuredVehicle /g)?.length, 9);
  });

  it('pone el precio con formato, y "Click for Quote!" cuando no hay', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/inventory-json.asp': respuesta([UNIDAD, { ...UNIDAD, id: 7, price: undefined }]),
    });

    const salida = await aplicarShims(
      '<% RenderFeatured oPromos, "x" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informeVacio(),
    );

    assert.match(salida, /\$12,995/);
    assert.match(salida, /Click for Quote!/);
  });

  it('escapa lo que venga del endpoint, para no romper el markup', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/inventory-json.asp': respuesta([
        { ...UNIDAD, model: '<script>alert(1)</script>', notes: 'a & b "c"' },
      ]),
    });

    const salida = await aplicarShims(
      '<% RenderFeatured oPromos, "x" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informeVacio(),
    );

    assert.doesNotMatch(salida, /<script>alert/);
    assert.match(salida, /&lt;script&gt;/);
    assert.match(salida, /a &amp; b &quot;c&quot;/);
  });

  it('cuando el endpoint no contesta, deja la llamada y lo dice', async () => {
    const { fetchEndpoint } = endpointFalso({});
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<% RenderFeatured oPromos, "x" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.match(salida, /RenderFeatured/);
    assert.equal(informe.featuredError, 'the endpoint did not answer');
    assert.equal(informe.featured, 0);
  });

  it('un JSON roto se reporta en vez de tumbar la pagina', async () => {
    const { fetchEndpoint } = endpointFalso({ '/inventory-json.asp': 'esto no es JSON' });
    const informe = informeVacio();

    const salida = await aplicarShims(
      '<% RenderFeatured oPromos, "x" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.match(salida, /RenderFeatured/);
    assert.match(informe.featuredError, /did not return JSON/);
  });

  it('pasa el error que mande el propio endpoint', async () => {
    const { fetchEndpoint } = endpointFalso({
      '/inventory-json.asp': JSON.stringify({ ok: false, error: 'sin base de datos' }),
    });
    const informe = informeVacio();

    await aplicarShims(
      '<% RenderFeatured oPromos, "x" %>',
      { fetchEndpoint, origen: 'https://a.test' },
      informe,
    );

    assert.equal(informe.featuredError, 'sin base de datos');
  });
});
