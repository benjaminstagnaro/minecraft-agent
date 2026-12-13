import { describe, expect, it } from 'vitest';
import { toClaudeTool } from '../src/agent/tools.js';
import { TOOLS } from '../src/tools/registry.js';
import type { Tool } from '../src/tools/types.js';

describe('herramientas tal como las ve Claude', () => {
  const tools = (TOOLS as readonly Tool[]).map(toClaudeTool);

  it('cada una tiene nombre único, descripción y un esquema de objeto', () => {
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(20);
      expect(tool.input_schema.type).toBe('object');
    }
  });

  it('entregar y ponerse en la mano (pedidos de Benjamín en el juego)', () => {
    const give = tools.find((t) => t.name === 'give_item');
    const equip = tools.find((t) => t.name === 'equip_item');
    expect(give?.input_schema.required).toEqual(['item', 'player']);
    expect(equip?.input_schema.required).toEqual(['item']);
  });

  it('collect_block acepta "hasta tener X" (until_item), opcional', () => {
    const collect = tools.find((t) => t.name === 'collect_block');
    const properties = collect?.input_schema.properties as Record<string, unknown>;
    expect(properties).toHaveProperty('until_item');
    expect(collect?.input_schema.required).not.toContain('until_item');
  });
});
