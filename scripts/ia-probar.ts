/**
 * Verifica que la API key y los modelos del .env funcionan, con UNA llamada mínima a cada
 * modelo (cuesta fracciones de centavo). Nunca muestra la key.
 *
 * Uso: npm run ia:probar
 */
import Anthropic from '@anthropic-ai/sdk';
import { addUsage, describeUsage, emptyUsage } from '../src/agent/pricing.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { ENV_FILE } from './lib/paths.js';

async function probe(client: Anthropic, model: string, envVar: string): Promise<boolean> {
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 2000,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: 'Responde solo con la palabra "listo", en minúsculas.' }],
    });
    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join(' ')
      .trim();
    const usage = describeUsage(model, addUsage(emptyUsage(), response.usage));
    console.log(`✔ ${envVar}=${model}: respondió "${text}" — ${usage}`);
    return true;
  } catch (error) {
    // Del más específico al más general (clases del SDK, sin comparar textos).
    let reason: string;
    if (error instanceof Anthropic.AuthenticationError) {
      reason = 'la API key no es válida (¿copiada incompleta o revocada?)';
    } else if (error instanceof Anthropic.PermissionDeniedError) {
      reason = 'la API key no tiene permiso para este modelo';
    } else if (error instanceof Anthropic.NotFoundError) {
      reason = `el modelo no existe: revisa ${envVar} en .env`;
    } else if (error instanceof Anthropic.RateLimitError) {
      reason = 'demasiadas solicitudes: espera un minuto y prueba de nuevo';
    } else if (error instanceof Anthropic.APIConnectionError) {
      reason = 'no hay conexión con la API (¿internet?)';
    } else if (error instanceof Anthropic.APIError) {
      reason = `error ${error.status ?? '?'}: ${error.message}`;
    } else {
      throw error;
    }
    console.log(`✖ ${envVar}=${model}: ${reason}`);
    return false;
  }
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(ENV_FILE);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
  if (!config.ai) {
    console.log('No hay ANTHROPIC_API_KEY en .env: la IA está apagada.');
    process.exit(1);
  }

  // Lee ANTHROPIC_API_KEY del entorno (cargado desde .env); nunca la imprimimos.
  const client = new Anthropic();
  const results = [
    await probe(client, config.ai.fastModel, 'MODELO_RAPIDO'),
    await probe(client, config.ai.plannerModel, 'MODELO_PLANIFICADOR'),
  ];
  const ok = results.every(Boolean);
  console.log(ok ? '\nIA lista.' : '\nHay problemas: revisa los mensajes de arriba.');
  process.exit(ok ? 0 : 1);
}

void main();
