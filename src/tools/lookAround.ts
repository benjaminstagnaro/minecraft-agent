import { z } from 'zod';
import { spanishName } from '../bot/names.js';
import type { Tool } from './types.js';

/** Grupos de bloques que le sirven al agente para planificar (qué hay cerca). */
const INTERESTING: Record<string, (name: string) => boolean> = {
  troncos: (n) => n.endsWith('_log') && !n.startsWith('stripped_'),
  piedra: (n) => n === 'stone' || n === 'cobblestone' || n === 'deepslate',
  carbón: (n) => n === 'coal_ore' || n === 'deepslate_coal_ore',
  hierro: (n) => n === 'iron_ore' || n === 'deepslate_iron_ore',
  arena: (n) => n === 'sand',
  grava: (n) => n === 'gravel',
  agua: (n) => n === 'water',
  lava: (n) => n === 'lava',
  'mesas de crafteo': (n) => n === 'crafting_table',
  hornos: (n) => n === 'furnace',
  cofres: (n) => n === 'chest',
};

const LIVING_TYPES = new Set([
  'player',
  'hostile',
  'mob',
  'animal',
  'passive',
  'water_creature',
  'ambient',
]);

const input = z.object({
  radius: z
    .number()
    .int()
    .min(4)
    .max(48)
    .optional()
    .describe('Radio de búsqueda en bloques (por defecto 24)'),
});

export const lookAroundTool: Tool<typeof input> = {
  name: 'look_around',
  description:
    'Describe lo que hay cerca del bot: recursos (árboles por tipo, piedra, carbón, hierro, ' +
    'arena, agua, lava), mesas de crafteo, hornos y cofres, con la distancia al más cercano, ' +
    'y los jugadores y animales o monstruos cercanos. Úsala antes de planificar si no sabes ' +
    'qué recursos hay, o si el jugador pregunta qué hay alrededor.',
  input,
  timeoutMs: 10_000,
  run({ bot }, args) {
    const radius = args.radius ?? 24;
    const here = bot.entity.position;

    const resources: string[] = [];
    for (const [label, matches] of Object.entries(INTERESTING)) {
      const ids = Object.values(bot.registry.blocksByName)
        .filter((block) => matches(block.name))
        .map((block) => block.id);
      if (ids.length === 0) continue;
      const found = bot.findBlocks({ matching: ids, maxDistance: radius, count: 200 });
      if (found.length === 0) continue;
      const nearest = Math.min(...found.map((p) => p.distanceTo(here)));
      // Para los troncos, el detalle por tipo de madera (para elegir cuál talar).
      let detail = '';
      if (label === 'troncos') {
        const byType = new Map<string, number>();
        for (const pos of found) {
          const name = bot.blockAt(pos)?.name;
          if (name) byType.set(name, (byType.get(name) ?? 0) + 1);
        }
        detail = ` (${[...byType].map(([n, c]) => `${c} ${spanishName(n)}`).join(', ')})`;
      }
      const many = found.length >= 200 ? 'más de 200' : String(found.length);
      resources.push(`${label}: ${many}${detail}, el más cercano a ${nearest.toFixed(0)} bloques`);
    }

    const creatures = Object.values(bot.entities)
      .filter((e) => e !== bot.entity && e.position.distanceTo(here) <= radius)
      // minecraft-data clasifica los seres vivos con varios nombres según la versión.
      .filter((e) => LIVING_TYPES.has(String(e.type)))
      .map((e) => {
        const name = e.type === 'player' ? `jugador ${e.username ?? '?'}` : (e.name ?? 'criatura');
        const kind = e.type === 'hostile' ? ' (hostil)' : '';
        return `${name}${kind} a ${e.position.distanceTo(here).toFixed(0)} bloques`;
      });

    const message =
      `En un radio de ${radius} bloques. Recursos: ${resources.join('; ') || 'nada destacable'}. ` +
      `Seres cerca: ${creatures.join(', ') || 'nadie'}.`;
    return Promise.resolve({
      ok: true,
      message,
      data: { radius, resources, creatures },
    });
  },
};
