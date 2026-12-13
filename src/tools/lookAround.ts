import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { z } from 'zod';
import { knownSpanishName, spanishName } from '../bot/names.js';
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

/** Terreno y vegetación comunes: no vale la pena nombrarlos como "otros bloques". */
const ORDINARY = new Set([
  'air',
  'cave_air',
  'void_air',
  'grass_block',
  'dirt',
  'coarse_dirt',
  'podzol',
  'rooted_dirt',
  'mud',
  'bedrock',
  'tuff',
  'granite',
  'diorite',
  'andesite',
  'calcite',
  'red_sand',
  'sandstone',
  'clay',
  'snow',
  'snow_block',
  'ice',
  'short_grass',
  'tall_grass',
  'fern',
  'large_fern',
  'dead_bush',
  'bush',
  'seagrass',
  'tall_seagrass',
  'kelp',
  'kelp_plant',
  'vine',
  'moss_block',
  'moss_carpet',
  'leaf_litter',
  'short_dry_grass',
  'tall_dry_grass',
  'sweet_berry_bush',
  'dandelion',
  'poppy',
  'cornflower',
  'azure_bluet',
  'oxeye_daisy',
  'allium',
  'lily_of_the_valley',
  'wildflowers',
  'brown_mushroom',
  'red_mushroom',
]);

/**
 * ¿Es un bloque común del paisaje? Los demás (yunques, puertas, camas, antorchas, lana...)
 * suelen ser cosas puestas por jugadores, y vale la pena nombrarlos (Benjamín preguntó qué
 * había cerca y el bot no mencionó sus yunques).
 */
export function isOrdinaryBlock(name: string): boolean {
  if (ORDINARY.has(name) || name.endsWith('_leaves') || name.endsWith('_ore')) return true;
  return Object.values(INTERESTING).some((matches) => matches(name));
}

/**
 * Recursos útiles alrededor de `center` ("troncos: 12 (12 troncos de abeto), el más cercano a
 * 5 bloques"). También va en la situación de cada pedido: sin esto, con el inventario vacío
 * Claude le pedía madera al jugador en vez de ir a talar los árboles de al lado.
 */
export function describeResources(bot: Bot, center: Vec3, radius: number): string[] {
  const resources: string[] = [];
  for (const [label, matches] of Object.entries(INTERESTING)) {
    const ids = Object.values(bot.registry.blocksByName)
      .filter((block) => matches(block.name))
      .map((block) => block.id);
    if (ids.length === 0) continue;
    const found = bot.findBlocks({ point: center, matching: ids, maxDistance: radius, count: 200 });
    if (found.length === 0) continue;
    const nearest = Math.min(...found.map((p) => p.distanceTo(center)));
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
  return resources;
}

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
  center: z
    .object({ x: z.number().int(), y: z.number().int(), z: z.number().int() })
    .optional()
    .describe(
      'Centro de la búsqueda (por defecto, donde estás tú). Si el jugador pregunta qué hay ' +
        'cerca de ÉL, usa su posición.',
    ),
});

export const lookAroundTool: Tool<typeof input> = {
  name: 'look_around',
  description:
    'Describe lo que hay alrededor de ti (o de una posición): recursos (árboles por tipo, ' +
    'piedra, carbón, hierro, arena, agua, lava), mesas de crafteo, hornos y cofres, otros ' +
    'bloques poco comunes (como yunques, puertas o camas, que suelen ser de jugadores), y los ' +
    'jugadores, animales y monstruos cercanos, con distancias. Úsala antes de planificar si ' +
    'no sabes qué recursos hay, o si el jugador pregunta qué hay alrededor.',
  input,
  timeoutMs: 10_000,
  run({ bot }, args) {
    const radius = args.radius ?? 24;
    const center = args.center
      ? new Vec3(args.center.x, args.center.y, args.center.z)
      : bot.entity.position.floored();
    const find = (matching: number[] | ((block: { name: string }) => boolean), count: number) =>
      bot.findBlocks({ point: center, matching, maxDistance: radius, count });

    const resources = describeResources(bot, center, radius);

    // Otros bloques poco comunes (lo que suele haber puesto un jugador), los más cercanos primero.
    const others = new Map<string, { count: number; nearest: number }>();
    for (const pos of find((block) => !isOrdinaryBlock(block.name), 400)) {
      const block = bot.blockAt(pos);
      if (!block) continue;
      const label = knownSpanishName(block.name) ?? block.displayName;
      const distance = pos.distanceTo(center);
      const entry = others.get(label) ?? { count: 0, nearest: Infinity };
      others.set(label, { count: entry.count + 1, nearest: Math.min(entry.nearest, distance) });
    }
    const notable = [...others]
      .sort(([, a], [, b]) => a.nearest - b.nearest)
      .slice(0, 10)
      .map(([label, e]) => `${e.count} ${label} (a ${e.nearest.toFixed(0)})`);

    const creatures = Object.values(bot.entities)
      .filter((e) => e !== bot.entity && e.position.distanceTo(center) <= radius)
      // minecraft-data clasifica los seres vivos con varios nombres según la versión.
      .filter((e) => LIVING_TYPES.has(String(e.type)))
      .map((e) => {
        const name = e.type === 'player' ? `jugador ${e.username ?? '?'}` : (e.name ?? 'criatura');
        const kind = e.type === 'hostile' ? ' (hostil)' : '';
        return `${name}${kind} a ${e.position.distanceTo(center).toFixed(0)} bloques`;
      });

    const where = args.center ? `de (${center.x}, ${center.y}, ${center.z})` : 'de ti';
    const message =
      `En un radio de ${radius} bloques alrededor ${where}. ` +
      `Recursos: ${resources.join('; ') || 'nada destacable'}. ` +
      `Otros bloques: ${notable.join(', ') || 'ninguno'}. ` +
      `Seres cerca: ${creatures.join(', ') || 'nadie'}.`;
    return Promise.resolve({
      ok: true,
      message,
      data: { radius, center: { x: center.x, y: center.y, z: center.z } },
    });
  },
};
