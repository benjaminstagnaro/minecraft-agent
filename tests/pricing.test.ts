import { describe, expect, it } from 'vitest';
import { addUsage, describeUsage, emptyUsage, estimateCostUsd } from '../src/agent/pricing.js';

const apiUsage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) =>
  ({
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
  }) as Parameters<typeof addUsage>[1];

describe('tokens y costo por tarea', () => {
  it('suma el uso de varias llamadas', () => {
    const total = addUsage(addUsage(emptyUsage(), apiUsage(100, 20)), apiUsage(50, 10, 400));
    expect(total).toEqual({ input: 150, output: 30, cacheRead: 400, cacheWrite: 0 });
  });

  it('estima el costo con los precios del modelo', () => {
    // Haiku 5.5: US$0,10 / 0,50 por millón → 1M de entrada + 1M de salida = US$0,60.
    const usage = { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 };
    expect(estimateCostUsd('claude-haiku-5-5', usage)).toBeCloseTo(0.6);
    expect(estimateCostUsd('claude-opus-5-5', usage)).toBeCloseTo(24);
  });

  it('el caché es más barato que la entrada normal', () => {
    const fresh = { input: 10_000, output: 0, cacheRead: 0, cacheWrite: 0 };
    const cached = { input: 0, output: 0, cacheRead: 10_000, cacheWrite: 0 };
    expect(estimateCostUsd('claude-opus-5-5', cached)!).toBeLessThan(
      estimateCostUsd('claude-opus-5-5', fresh)!,
    );
  });

  it('modelo desconocido: sin precio (no inventa)', () => {
    expect(estimateCostUsd('claude-futuro-9', emptyUsage())).toBeUndefined();
    expect(describeUsage('claude-futuro-9', emptyUsage())).not.toContain('US$');
  });

  it('muestra montos chicos sin redondearlos a cero', () => {
    const tiny = { input: 29, output: 4, cacheRead: 0, cacheWrite: 0 };
    expect(describeUsage('claude-haiku-5-5', tiny)).toContain('US$0.0000049');
  });
});
