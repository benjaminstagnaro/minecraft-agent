import { describe, expect, it } from 'vitest';
import { headSubmerged } from '../src/bot/reflexes.js';

describe('headSubmerged: ¿tiene la cabeza bajo el agua?', () => {
  // Agua en y=60 y 61 en la columna (0, 0).
  const water = new Set(['0,60,0', '0,61,0']);
  const isLiquidAt = (x: number, y: number, z: number) => water.has(`${x},${y},${z}`);

  it('parado en el fondo (pies en 60, ojos en 61,62): sí', () => {
    expect(headSubmerged({ x: 0.5, y: 60, z: 0.5 }, isLiquidAt)).toBe(true);
  });

  it('flotando con los ojos sobre el agua (pies en 60,5, ojos en 62,1): no', () => {
    expect(headSubmerged({ x: 0.5, y: 60.5, z: 0.5 }, isLiquidAt)).toBe(false);
  });

  it('en tierra firme: no', () => {
    expect(headSubmerged({ x: 5.5, y: 60, z: 5.5 }, isLiquidAt)).toBe(false);
  });
});
