import assert from 'node:assert/strict';
import tls from 'node:tls';
import { after, describe, it } from 'node:test';
import { buildSecureOptions } from '../src/tlsca.ts';
import type { Config } from '../src/types.ts';
import { borrar, carpetaTemporal, escribir } from './ayuda.ts';

const temporales: string[] = [];
function carpeta(): string {
  const dir = carpetaTemporal('tlsca');
  temporales.push(dir);
  return dir;
}
after(() => temporales.forEach(borrar));

const cfg = (extra: Partial<Config>): Config =>
  ({ rejectUnauthorized: true, caFile: '', ...extra }) as Config;

// No es un certificado de verdad, pero buildSecureOptions solo lo recorta y lo
// suma a la lista: lo que se prueba es eso, no que TLS lo acepte.
const PEM = (nombre: string) =>
  `-----BEGIN CERTIFICATE-----\n${Buffer.from(nombre).toString('base64')}\n-----END CERTIFICATE-----`;

describe('buildSecureOptions', () => {
  it('sin CA solo pasa rejectUnauthorized', () => {
    assert.deepEqual(buildSecureOptions(cfg({})), { rejectUnauthorized: true });
  });

  it('respeta rejectUnauthorized en false, que es la salida de emergencia', () => {
    assert.deepEqual(buildSecureOptions(cfg({ rejectUnauthorized: false })), {
      rejectUnauthorized: false,
    });
  });

  it('suma la CA de la empresa a las que Node ya trae, no las reemplaza', () => {
    const dir = carpeta();
    const file = escribir(dir, 'empresa.pem', PEM('empresa'));
    const options = buildSecureOptions(cfg({ caFile: file }));

    assert.ok(Array.isArray(options.ca));
    const propias = options.ca.filter((c) => String(c).includes(Buffer.from('empresa').toString('base64')));
    assert.equal(propias.length, 1, 'esta la CA de la empresa');
    assert.ok(
      options.ca.length > 1 && options.ca.length >= tls.rootCertificates.length,
      'y siguen estando las de por defecto',
    );
  });

  it('lee varios certificados del mismo archivo (CA intermedia y raiz)', () => {
    const dir = carpeta();
    const file = escribir(dir, 'cadena.pem', `${PEM('intermedia')}\n${PEM('raiz')}\n`);
    const options = buildSecureOptions(cfg({ caFile: file }));

    const propias = (options.ca ?? []).filter((c) =>
      /BEGIN CERTIFICATE/.test(String(c)) &&
      (String(c).includes(Buffer.from('intermedia').toString('base64')) ||
        String(c).includes(Buffer.from('raiz').toString('base64'))),
    );
    assert.equal(propias.length, 2);
  });

  it('avisa claro cuando el archivo del .env no existe', () => {
    assert.throws(
      () => buildSecureOptions(cfg({ caFile: 'C:/no/existe/empresa.pem' })),
      /does not exist/,
    );
  });

  it('avisa cuando el archivo no trae ningun certificado (el .cer binario tipico)', () => {
    const dir = carpeta();
    const file = escribir(dir, 'malo.pem', 'esto no es un certificado');
    assert.throws(() => buildSecureOptions(cfg({ caFile: file })), /no PEM certificate/);
  });
});
