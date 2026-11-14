import { describe, expect, it } from 'vitest';
import { isOrdinaryBlock } from '../src/tools/lookAround.js';

describe('isOrdinaryBlock (qué vale la pena nombrar en "qué hay cerca")', () => {
  it.each(['anvil', 'oak_door', 'red_bed', 'torch', 'white_wool', 'oak_planks', 'glass'])(
    '%s se nombra (suele ser de un jugador)',
    (name) => expect(isOrdinaryBlock(name)).toBe(false),
  );

  it.each(['grass_block', 'dirt', 'short_grass', 'spruce_leaves', 'poppy', 'air'])(
    '%s es paisaje común',
    (name) => expect(isOrdinaryBlock(name)).toBe(true),
  );

  it.each(['spruce_log', 'coal_ore', 'stone', 'water', 'crafting_table'])(
    '%s ya sale en "recursos": no se repite',
    (name) => expect(isOrdinaryBlock(name)).toBe(true),
  );
});
