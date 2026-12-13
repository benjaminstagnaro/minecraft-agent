import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { Tool } from '../tools/types.js';

/**
 * Herramientas tal como las ve Claude: nombre, descripción y JSON Schema de los parámetros,
 * generado desde el mismo esquema zod que valida la entrada al ejecutarlas.
 */
export function toClaudeTool(tool: Tool): Anthropic.Tool {
  const schema = cleanSchema(z.toJSONSchema(tool.input)) as Anthropic.Tool.InputSchema;
  return { name: tool.name, description: tool.description, input_schema: schema };
}

/** Quita ruido que agrega zod: `$schema` y los límites ±9e15 de los enteros. */
function cleanSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanSchema);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === '$schema') continue;
    const huge = typeof child === 'number' && Math.abs(child) >= Number.MAX_SAFE_INTEGER;
    if ((key === 'minimum' || key === 'maximum') && huge) continue;
    out[key] = cleanSchema(child);
  }
  return out;
}

/** Herramientas de movimiento (las ejecuta el agente con el MovementController). */
export const MOVEMENT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'come_to_player',
    description:
      'Camina hasta el jugador que te habló y espera a llegar. Úsala cuando te pida que vengas ' +
      'o te acerques ("ven", "acércate", "vente para acá").',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'follow_player',
    description:
      'Empieza a seguir al jugador que te habló, hasta que diga "@bot para". Úsala cuando te pida ' +
      'que lo sigas o lo acompañes. Después de usarla, termina con una frase corta.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
];
