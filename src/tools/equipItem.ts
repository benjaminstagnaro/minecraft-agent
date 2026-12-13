import { z } from 'zod';
import { spanishName } from '../bot/names.js';
import type { Tool } from './types.js';

const SLOTS = ['hand', 'off-hand', 'head', 'torso', 'legs', 'feet'] as const;
const SLOT_ES: Record<(typeof SLOTS)[number], string> = {
  hand: 'en la mano',
  'off-hand': 'en la mano izquierda',
  head: 'en la cabeza',
  torso: 'en el pecho',
  legs: 'en las piernas',
  feet: 'en los pies',
};

const input = z.object({
  item: z.string().min(1).describe('ID del ítem, ej: "stone_pickaxe" o "iron_helmet"'),
  slot: z
    .enum(SLOTS)
    .optional()
    .describe('Dónde: "hand" (por defecto), "off-hand" (mano izquierda) o armadura'),
});

/**
 * Ponerse algo en la mano o la armadura. Benjamín pidió "ponte el pico de piedra en la mano
 * para verlo" y el bot no tenía cómo.
 */
export const equipItemTool: Tool<typeof input> = {
  name: 'equip_item',
  description:
    'Se pone un ítem de tu inventario en la mano (para mostrarlo o usarlo) o se pone armadura. ' +
    'Úsala si te piden "ponte X en la mano", "muéstrame X", "equípate X" o "ponte el casco".',
  input,
  timeoutMs: 10_000,
  async run({ bot }, args) {
    const item = bot.registry.itemsByName[args.item];
    if (!item) return { ok: false, message: `No conozco el ítem: ${args.item}.` };
    const name = spanishName(item.name);
    const owned = bot.inventory.items().find((i) => i.type === item.id);
    const slot = args.slot ?? 'hand';
    const destSlot = bot.getEquipmentDestSlot(slot);
    // Ya puesto (ej: la armadura no está en items(), que es solo la mochila).
    if (!owned && bot.inventory.slots[destSlot]?.type === item.id) {
      return { ok: true, message: `Ya tengo ${name} ${SLOT_ES[slot]}.` };
    }
    if (!owned) return { ok: false, message: `No tengo ${name}.` };

    try {
      await bot.equip(owned, slot);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `No pude ponerme ${name} ${SLOT_ES[slot]}: ${detail}.` };
    }
    const placed = bot.inventory.slots[bot.getEquipmentDestSlot(slot)]?.type === item.id;
    return placed
      ? { ok: true, message: `Listo: tengo ${name} ${SLOT_ES[slot]}.` }
      : { ok: false, message: `Intenté ponerme ${name} ${SLOT_ES[slot]}, pero no quedó puesto.` };
  },
};
