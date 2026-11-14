import type Anthropic from '@anthropic-ai/sdk';

/**
 * Tokens gastados (suma de varias llamadas) y su costo estimado.
 *
 * Los precios son solo para mostrar en los logs cuánto costó cada tarea (regla 3 del
 * proyecto: loguear tokens por tarea). El valor real está en la consola de Anthropic.
 */
export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** US$ por millón de tokens (tabla de modelos de Anthropic, nov 2026). */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
};
// Leer del caché cuesta 0,1× la entrada; escribirlo (5 min), 1,25×.
const CACHE_READ = 0.1;
const CACHE_WRITE = 1.25;

export const emptyUsage = (): TokenUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

/** Suma el `usage` de una respuesta de la API al acumulado. */
export function addUsage(total: TokenUsage, usage: Anthropic.Usage): TokenUsage {
  return {
    input: total.input + usage.input_tokens,
    output: total.output + usage.output_tokens,
    cacheRead: total.cacheRead + (usage.cache_read_input_tokens ?? 0),
    cacheWrite: total.cacheWrite + (usage.cache_creation_input_tokens ?? 0),
  };
}

/** Costo estimado en US$, o `undefined` si no conocemos el precio del modelo. */
export function estimateCostUsd(model: string, usage: TokenUsage): number | undefined {
  const price = PRICES[model];
  if (!price) return undefined;
  const perToken = (perMillion: number): number => perMillion / 1_000_000;
  return (
    usage.input * perToken(price.input) +
    usage.cacheRead * perToken(price.input * CACHE_READ) +
    usage.cacheWrite * perToken(price.input * CACHE_WRITE) +
    usage.output * perToken(price.output)
  );
}

/** "1.234 tokens de entrada, 56 de salida (≈ US$0,0002)" para los logs. */
export function describeUsage(model: string, usage: TokenUsage): string {
  const cost = estimateCostUsd(model, usage);
  const cached =
    (usage.cacheRead > 0 ? `, ${usage.cacheRead} leídos del caché` : '') +
    (usage.cacheWrite > 0 ? `, ${usage.cacheWrite} guardados en caché` : '');
  // Montos chicos con 2 cifras significativas (Haiku cuesta millonésimas por llamada).
  const shown = cost === undefined ? '' : cost < 0.001 ? cost.toPrecision(2) : cost.toFixed(4);
  const price = cost === undefined ? '' : ` (≈ US$${shown})`;
  return `${usage.input} tokens de entrada${cached}, ${usage.output} de salida${price}`;
}
