import { describe, expect, it } from 'vitest';
import { chooseStairs, planStairs, type Cell } from '../src/tools/stairs.js';

/**
 * Mundo de mentira: pasto en y=64, tierra de 61 a 63, piedra de 60 hacia abajo y aire arriba.
 * `extra` cambia celdas puntuales ("x,y,z" → nombre).
 */
function world(extra: Record<string, string> = {}) {
  return (x: number, y: number, z: number): Cell => {
    const name =
      extra[`${x},${y},${z}`] ??
      (y >= 65 ? 'air' : y === 64 ? 'grass_block' : y >= 61 ? 'dirt' : 'stone');
    const liquid = name === 'water' || name === 'lava';
    return { name, solid: name !== 'air' && !liquid, liquid };
  };
}
const isStone = (name: string) => name === 'stone';
const start = { x: 0, y: 65, z: 0 }; // parado sobre el pasto
const east = { x: 1, z: 0 };

describe('planStairs: escalera hacia abajo, como un jugador', () => {
  it('avanza 1 y baja 1 por escalón, y llega a la piedra en el 5º', () => {
    const plan = planStairs(start, east, 6, world(), isStone);
    expect(plan.stop).toBeUndefined();
    expect(plan.steps).toHaveLength(6);
    // 1er escalón: solo el pasto de adelante (lo de arriba es aire).
    expect(plan.steps[0]).toEqual({
      dig: [{ x: 1, y: 64, z: 0 }],
      feet: { x: 1, y: 64, z: 0 },
      targets: 0,
    });
    expect(plan.steps.map((s) => s.targets)).toEqual([0, 0, 0, 0, 1, 2]);
    expect(plan.steps[5]?.feet).toEqual({ x: 6, y: 59, z: 0 });
  });

  it('se detiene si hay agua al lado (se inundaría)', () => {
    const plan = planStairs(start, east, 6, world({ '3,62,1': 'water' }), isStone);
    expect(plan.steps).toHaveLength(2);
    expect(plan.stop).toMatch(/agua o lava/);
  });

  it('se detiene si debajo del próximo escalón hay una cueva', () => {
    const plan = planStairs(start, east, 6, world({ '2,62,0': 'air' }), isStone);
    expect(plan.steps).toHaveLength(1);
    expect(plan.stop).toMatch(/hueco o una cueva/);
  });

  it('nunca pica construcciones', () => {
    const plan = planStairs(start, east, 6, world({ '2,63,0': 'oak_planks' }), isStone);
    expect(plan.steps).toHaveLength(1);
    expect(plan.stop).toMatch(/oak_planks.*no es terreno natural/);
  });

  it('no pica bajo arena o grava (se le caería encima)', () => {
    const plan = planStairs(start, east, 6, world({ '3,65,0': 'sand' }), isStone);
    expect(plan.steps).toHaveLength(2);
    expect(plan.stop).toMatch(/grava o arena encima/);
  });
});

describe('chooseStairs: elige la dirección', () => {
  it('descarta la que tiene agua y toma otra que llega a la piedra', () => {
    const choice = chooseStairs(start, 8, world({ '2,63,1': 'water' }), isStone);
    expect('dir' in choice && choice.dir.x).toBe(-1);
  });

  it('si ninguna dirección es segura, explica por qué', () => {
    // Un foso de agua alrededor, a la altura de la tierra.
    const moat: Record<string, string> = {};
    for (const [x, z] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      moat[`${x},63,${z}`] = 'water';
    }
    const choice = chooseStairs(start, 8, world(moat), isStone);
    expect('reason' in choice && choice.reason).toMatch(/agua o lava/);
  });
});
