import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { ROOT } from './env.js';

// Certificados de confianza que Node ya trae (incluye, en Node 22+, los del
// almacén de Windows, que es de donde salen las CA internas de la empresa).
function certificadosPorDefecto() {
  if (typeof tls.getCACertificates === 'function') {
    try {
      return tls.getCACertificates('default');
    } catch {
      /* cae al bundle de abajo */
    }
  }
  return [...tls.rootCertificates];
}

// Lee un .pem (o .crt) con una o varias CA y las SUMA a las de por defecto.
// Sumarlas, en vez de reemplazarlas, evita que fijar la CA de la empresa
// rompa cualquier otro servidor con certificado público.
export function buildSecureOptions(cfg) {
  const options = { rejectUnauthorized: cfg.rejectUnauthorized };
  if (!cfg.caFile) return options;

  const file = path.resolve(ROOT, cfg.caFile);
  if (!fs.existsSync(file)) {
    throw new Error(`No existe el archivo de CA indicado en el .env: ${file}`);
  }

  const pem = fs.readFileSync(file, 'utf8');
  const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (!certs || certs.length === 0) {
    throw new Error(
      `${file} no contiene ningún certificado en formato PEM (debe empezar con -----BEGIN CERTIFICATE-----).`,
    );
  }

  options.ca = [...certificadosPorDefecto(), ...certs];
  return options;
}
