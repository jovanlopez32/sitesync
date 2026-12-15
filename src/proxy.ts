import type { FastifyReply, FastifyRequest } from 'fastify';
import { mensajeDeError } from './errors.ts';
import type { Config } from './types.ts';

// El preview no ejecuta ASP, pero el servidor real si. Todo lo que la carpeta
// local no puede resolver (los endpoints *-json.asp, /src/js/..., /imglib/...)
// se le pide al sitio publicado y se pasa tal cual.
//
// A proposito se manda lo minimo: ni cookies, ni sesion, ni nada que
// identifique a quien esta trabajando. Es una lectura anonima, igual que la de
// cualquier visitante.
const CABECERAS_QUE_NO_SE_PASAN = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'set-cookie',
  'strict-transport-security',
]);

export function upstreamFor(cfg: Config, site: string): string {
  if (!cfg.previewUrl) return '';
  return cfg.previewUrl.replace(/\{site\}/g, site).replace(/\/+$/, '');
}

export async function proxyRequest(
  upstream: string,
  urlPath: string,
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const target = upstream + urlPath;

  let res: Response;
  try {
    res = await fetch(target, {
      headers: {
        accept: req.headers.accept ?? '*/*',
        'user-agent': 'sitesync-dev',
      },
      redirect: 'follow',
    });
  } catch (err) {
    const motivo = mensajeDeError(err);
    console.log(`[proxy] ${urlPath} -> failed: ${motivo}`);
    return reply
      .code(502)
      .type('text/plain; charset=utf-8')
      .send(`sitesync could not reach ${target}\n${motivo}`);
  }

  const body = Buffer.from(await res.arrayBuffer());
  console.log(`[proxy] ${urlPath} -> ${res.status} (${body.length} bytes)`);

  for (const [name, value] of res.headers) {
    if (!CABECERAS_QUE_NO_SE_PASAN.has(name.toLowerCase())) reply.header(name, value);
  }
  return reply.code(res.status).send(body);
}
