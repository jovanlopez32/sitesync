import './entorno-de-prueba.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { USUARIO_DE_PRUEBA } from './entorno-de-prueba.ts';
import {
  DEFAULT_ENVIRONMENT,
  ENVIRONMENTS,
  ENVIRONMENT_NAMES,
  hint,
  loadConfig,
  resolveEnvFor,
  resolveEnvName,
  siteDirFor,
  validateSiteName,
} from '../src/config.ts';
import type { Config } from '../src/types.ts';

describe('validateSiteName', () => {
  it('acepta los nombres que usa la plataforma', () => {
    assert.equal(validateSiteName('fedtraining3'), 'fedtraining3');
    assert.equal(validateSiteName('mi-sitio_2.0'), 'mi-sitio_2.0');
  });

  it('rechaza cualquier cosa que sirva para salirse de la carpeta', () => {
    for (const malo of ['../otro', 'a/b', 'a\\b', './x', 'con espacio', 'dos..puntos/x']) {
      assert.throws(() => validateSiteName(malo), /Invalid site name/, `deberia rechazar: ${malo}`);
    }
  });

  it('pide el nombre cuando no llega ninguno', () => {
    assert.throws(() => validateSiteName(''), /Missing site name/);
    assert.throws(() => validateSiteName(undefined), /Missing site name/);
  });
});

describe('resolveEnvName', () => {
  it('normaliza mayusculas', () => {
    assert.equal(resolveEnvName('LIVE'), 'live');
    assert.equal(resolveEnvName('Stage'), 'stage');
  });

  it('dice cuales son los validos cuando el entorno no existe', () => {
    assert.throws(() => resolveEnvName('prod'), /Unknown environment: "prod"/);
    assert.throws(() => resolveEnvName('prod'), /live, stage/);
  });

  it('distingue "falta el entorno" de "no existe"', () => {
    assert.throws(() => resolveEnvName(undefined), /Missing environment/);
  });
});

describe('entornos declarados', () => {
  it('son live y stage, y el de por defecto es stage', () => {
    assert.deepEqual(ENVIRONMENT_NAMES, ['live', 'stage']);
    assert.equal(DEFAULT_ENVIRONMENT, 'stage');
  });

  it('live no trae previewUrl, para no apuntar un proxy a produccion sin querer', () => {
    assert.equal(ENVIRONMENTS.live.defaults.previewUrl, '');
    assert.match(ENVIRONMENTS.stage.defaults.previewUrl, /\{site\}/);
  });
});

describe('resolveEnvFor', () => {
  it('respeta la bandera que se le pase', () => {
    assert.equal(resolveEnvFor('loQueSea', { live: true }), 'live');
    assert.equal(resolveEnvFor('loQueSea', { stage: true }), 'stage');
  });

  it('no deja pedir los dos entornos a la vez', () => {
    assert.throws(() => resolveEnvFor('x', { live: true, stage: true }), /not both/);
  });

  it('cae al entorno por defecto cuando el sitio no esta bajado', () => {
    assert.equal(resolveEnvFor('sitio-que-no-existe-12345', {}), DEFAULT_ENVIRONMENT);
  });
});

describe('hint', () => {
  const base = { envName: 'stage', localRoot: 'C:\\sites' } as unknown as Config;

  it('omite la bandera cuando ya es el entorno por defecto', () => {
    assert.equal(hint(base, 'pull', 'fedtraining3'), 'sitesync pull fedtraining3');
  });

  it('la agrega cuando no lo es, para que el consejo no mande a stage', () => {
    const live = { ...base, envName: 'live' } as Config;
    assert.equal(hint(live, 'init', 'fedtraining3'), 'sitesync init fedtraining3 --live');
  });

  it('deja el extra al final, despues de la bandera', () => {
    const live = { ...base, envName: 'live' } as Config;
    assert.equal(hint(live, 'init', 'x', ' --force'), 'sitesync init x --live --force');
  });
});

describe('siteDirFor', () => {
  it('separa cada entorno en su propia carpeta', () => {
    const cfg = { localRoot: path.join('C:', 'sites'), envName: 'stage' } as unknown as Config;
    assert.equal(siteDirFor(cfg, 'fedtraining3'), path.join('C:', 'sites', 'stage', 'fedtraining3'));
  });
});

describe('loadConfig', () => {
  it('arma stage con los defaults de la plataforma', () => {
    const cfg = loadConfig('stage');
    assert.equal(cfg.envName, 'stage');
    assert.equal(cfg.protocol, 'ftps');
    assert.equal(cfg.port, 21);
    assert.equal(cfg.remoteRoot, '/stage');
    assert.ok(path.isAbsolute(cfg.localRoot), 'localRoot tiene que quedar absoluto');
    assert.ok(Array.isArray(cfg.ignore) && cfg.ignore.includes('node_modules'));
    assert.equal(cfg.username, USUARIO_DE_PRUEBA, 'el entorno del sistema gana sobre el .env');
  });

  it('el LESS compartido se baja de live, que es la unica cuenta que lo tiene', () => {
    assert.equal(loadConfig('stage').platformEnv, 'live');
    assert.equal(loadConfig('stage').platformRemote, '/src/less');
  });

  it('se niega a trabajar con un entorno inventado', () => {
    assert.throws(() => loadConfig('produccion'), /Unknown environment/);
  });
});
