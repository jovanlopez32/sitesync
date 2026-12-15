// Las pruebas no deben depender del .env de quien las corre, ni verlo.
//
// loadEnv() deja que el entorno del sistema gane sobre el archivo, asi que con
// poner estas variables aqui alcanza: loadConfig arma una configuracion
// completa sin tocar credenciales de verdad. Este modulo se importa ANTES que
// cualquier otro, porque en ESM los import se evaluan en orden.
process.env.STAGE_USER ??= 'usuario-de-prueba';
process.env.STAGE_PASSWORD ??= 'clave-de-prueba';
process.env.LIVE_USER ??= 'usuario-de-prueba';
process.env.LIVE_PASSWORD ??= 'clave-de-prueba';

export const USUARIO_DE_PRUEBA = 'usuario-de-prueba';
