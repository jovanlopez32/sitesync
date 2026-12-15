// En TypeScript lo que atrapa un catch es unknown: puede ser un Error, pero
// tambien una cadena o cualquier otra cosa. Esto saca el mensaje sin tener que
// repetir la misma comprobacion en cada catch.
export function mensajeDeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return String(err);
}

// La primera linea del mensaje, que es la util cuando el servidor contesta con
// un error de varias lineas.
export function primeraLinea(err: unknown): string {
  return mensajeDeError(err).split('\n')[0] ?? '';
}
