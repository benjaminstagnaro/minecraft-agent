import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';

describe('parseConfig', () => {
  it('usa valores por defecto seguros', () => {
    const config = parseConfig({});
    expect(config.server).toEqual({ host: '127.0.0.1', port: 25565, version: '26.1.2' });
    expect(config.bot.name).toBe('Agente');
    expect(config.safety.allowRemoteServer).toBe(false);
  });

  it('trata variables vacías como no definidas', () => {
    expect(parseConfig({ MC_HOST: '', MC_PORT: '  ' }).server.host).toBe('127.0.0.1');
  });

  it('convierte puerto y booleanos', () => {
    const config = parseConfig({ MC_PORT: '25570', ALLOW_REMOTE_SERVER: 'true' });
    expect(config.server.port).toBe(25570);
    expect(config.safety.allowRemoteServer).toBe(true);
  });

  it('rechaza nombres de bot inválidos con un mensaje claro', () => {
    expect(() => parseConfig({ BOT_NAME: 'nombre con espacios' })).toThrow(ConfigError);
    expect(() => parseConfig({ BOT_NAME: 'ab' })).toThrow(/BOT_NAME/);
  });

  it('rechaza puertos fuera de rango', () => {
    expect(() => parseConfig({ MC_PORT: '70000' })).toThrow(/MC_PORT/);
  });
});

describe('parseConfig: IA', () => {
  // Valor de mentira: estos tests nunca llaman a la API.
  const KEY = 'sk-ant-de-mentira';
  const models = { MODELO_RAPIDO: 'claude-haiku-5-5', MODELO_PLANIFICADOR: 'claude-opus-5-5' };

  it('sin API key la IA queda apagada (el bot funciona con comandos fijos)', () => {
    expect(parseConfig({}).ai).toBeUndefined();
    expect(parseConfig({ ANTHROPIC_API_KEY: '  ', ...models }).ai).toBeUndefined();
  });

  it('con key y modelos: activa, con límite de pasos por defecto', () => {
    expect(parseConfig({ ANTHROPIC_API_KEY: KEY, ...models }).ai).toEqual({
      fastModel: 'claude-haiku-5-5',
      plannerModel: 'claude-opus-5-5',
      maxSteps: 12,
    });
    expect(parseConfig({ ANTHROPIC_API_KEY: KEY, ...models, MAX_STEPS: '5' }).ai?.maxSteps).toBe(5);
  });

  it('la key nunca se copia a la configuración (no puede salir en un log)', () => {
    const config = parseConfig({ ANTHROPIC_API_KEY: KEY, ...models });
    expect(JSON.stringify(config)).not.toContain(KEY);
  });

  it('con key pero sin modelos: error claro (el modelo va en .env, no en el código)', () => {
    expect(() => parseConfig({ ANTHROPIC_API_KEY: KEY })).toThrow(/MODELO_RAPIDO/);
  });

  it('rechaza IDs de modelo mal escritos y límites absurdos', () => {
    expect(() =>
      parseConfig({ ANTHROPIC_API_KEY: KEY, ...models, MODELO_RAPIDO: 'haiku' }),
    ).toThrow(/MODELO_RAPIDO/);
    expect(() => parseConfig({ ANTHROPIC_API_KEY: KEY, ...models, MAX_STEPS: '500' })).toThrow(
      /MAX_STEPS/,
    );
  });
});
