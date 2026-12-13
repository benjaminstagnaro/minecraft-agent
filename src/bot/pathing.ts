import type { Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';

const { Movements } = pathfinderPkg;

type Registry = Bot['registry'];

/**
 * Bloques que se pueden ATRAVESAR (no tienen colisión) pero hacen daño.
 *
 * El pathfinder considera "seguro" cualquier bloque sin colisión, salvo los de su lista
 * `blocksToAvoid`, que por defecto solo trae fuego, telaraña y lava. Sin esto, el bot
 * cruzaba los arbustos de bayas de los bosques de abeto y perdía vida.
 * (Lo encontró Benjamín probando en el juego; ver tests/pathing.test.ts.)
 */
export const HARMFUL_PASSABLE_BLOCKS = [
  'sweet_berry_bush', // pincha y frena
  'wither_rose', // aplica Wither
  'powder_snow', // te hundes y te congelas
  'soul_fire', // quema (el fuego normal ya viene evitado)
] as const;

/** IDs de los bloques dañinos que existen en esta versión de Minecraft. */
export function harmfulBlockIds(registry: Registry): number[] {
  return HARMFUL_PASSABLE_BLOCKS.flatMap((name) => {
    const block = registry.blocksByName[name];
    return block ? [block.id] : [];
  });
}

/**
 * Costo extra por pasar por una casilla vecina a un bloque dañino. El bot mide 0,6 de
 * ancho: aunque la ruta no entre al arbusto, al doblar junto a él lo roza y se pincha
 * (medido en la prueba e2e: la caja del bot se metía 0,25 bloques en el arbusto).
 * Es un costo y no una prohibición: en un bosque lleno de bayas igual encuentra camino,
 * solo que prefiere dar un rodeo de hasta ~5 bloques para no rozarlas.
 */
export const BRUSH_PENALTY = 5;

/** Mayor caída sin daño: en Minecraft el daño empieza al caer más de 3 bloques. */
export const SAFE_DROP = 3;

const NEIGHBORS_8 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** Devuelve el costo extra de pisar `position` según si tiene un bloque dañino al lado. */
export function brushPenalty(
  position: Vec3,
  blockTypeAt: (position: Vec3) => number | undefined,
  harmful: ReadonlySet<number>,
): number {
  for (const [dx, dz] of NEIGHBORS_8) {
    const type = blockTypeAt(position.offset(dx, 0, dz));
    if (type !== undefined && harmful.has(type)) return BRUSH_PENALTY;
  }
  return 0;
}

/**
 * Configuración de movimiento del bot:
 *  - No rompe bloques para abrirse paso (si te sigue a tu casa, no destruye las paredes).
 *  - Corre y hace parkour.
 *  - No atraviesa bloques dañinos y evita pasar rozándolos.
 */
export function createMovements(bot: Bot): InstanceType<typeof Movements> {
  const movements = new Movements(bot);
  movements.canDig = false;
  movements.allowSprinting = true;
  movements.allowParkour = true;
  // Caer más de 3 bloques quita vida. El pathfinder por defecto se tira hasta 4.
  movements.maxDropDown = SAFE_DROP;
  // Por defecto poner un bloque cuesta como un paso: para salir de una cueva armaba un pilar con
  // los adoquines que acababa de picar en vez de salir caminando por donde entró (lo vio
  // Benjamín). Así solo construye si no hay un camino razonable (ej: la punta de un árbol alto).
  movements.placeCost = PLACE_COST;

  const harmful = new Set(harmfulBlockIds(bot.registry));
  for (const id of harmful) movements.blocksToAvoid.add(id);

  const blockTypeAt = (position: Vec3): number | undefined => bot.blockAt(position)?.type;
  movements.exclusionAreasStep.push((block) => brushPenalty(block.position, blockTypeAt, harmful));
  return movements;
}

/** Costo que el pathfinder interpreta como "prohibido" (>= 100). */
const FORBIDDEN = 100;

/** Costo de poner un bloque (andamio) al moverse: como 8 pasos (el pathfinder trae 1). */
export const PLACE_COST = 8;

/**
 * Que el pathfinder no use como andamio ciertos ítems (lo que se está juntando, o los
 * ingredientes de lo que se va a fabricar). Devuelve cómo dejarlo como estaba.
 */
export function keepFromScaffolding(
  movements: { scafoldingBlocks: number[] },
  itemIds: Iterable<number>,
): () => void {
  const before = movements.scafoldingBlocks;
  const keep = new Set(itemIds);
  movements.scafoldingBlocks = before.filter((id) => !keep.has(id));
  return () => {
    movements.scafoldingBlocks = before;
  };
}

/** Líquidos y plantas acuáticas (siempre están en agua). */
const LIQUID_NAMES = new Set([
  'water',
  'lava',
  'bubble_column',
  'kelp',
  'kelp_plant',
  'seagrass',
  'tall_seagrass',
]);

export function isLiquidBlock(
  block: { name: string; properties: Record<string, unknown> } | undefined,
): boolean {
  if (!block) return false;
  return LIQUID_NAMES.has(block.name) || block.properties.waterlogged === true;
}

/** Recargo por pasar por agua al trabajar; más si es profunda (la cabeza queda sumergida). */
export const WATER_PENALTY = 10;
export const DEEP_WATER_PENALTY = 40;

/**
 * Para el pathfinder nadar cuesta lo mismo que caminar (`liquidCost` = 1): para llegar a una
 * grava cruzó un estanque, se hundió hasta el fondo con la cabeza bajo el agua y casi se ahoga
 * (lo vio Benjamín en un lago). Con esto rodea el agua; no se prohíbe, para que pueda salir si
 * ya está adentro.
 */
export function waterPenalty(
  position: { x: number; y: number; z: number },
  isLiquidAt: (x: number, y: number, z: number) => boolean,
): number {
  const { x, y, z } = position;
  if (!isLiquidAt(x, y, z)) return 0;
  return isLiquidAt(x, y + 1, z) ? DEEP_WATER_PENALTY : WATER_PENALTY;
}

type PathBlock = Parameters<InstanceType<typeof Movements>['safeToBreak']>[0];

/**
 * Movimiento "de trabajo" (por ejemplo, para talar): igual que el normal, pero puede
 * romper bloques en el camino SOLO si `canBreak` lo permite (ej: hojas naturales y el
 * bloque objetivo). Nunca abre un hoyo en una pared tuya para llegar a un árbol.
 */
export function createWorkMovements(
  bot: Bot,
  canBreak: (block: PathBlock) => boolean,
  /** Recargo por atravesar (y por lo tanto romper) un bloque: ej. hojas, para preferir rodear. */
  passPenalty?: (block: PathBlock) => number,
): InstanceType<typeof Movements> {
  const movements = createMovements(bot);
  movements.canDig = true;
  movements.exclusionAreasBreak.push((block) => (canBreak(block) ? 0 : FORBIDDEN));
  // Ojo: el pathfinder NO suma el costo de exclusionAreasBreak (solo lo usa como sí/no), pero
  // sí suma exclusionAreasStep en cada bloque que atraviesa un movimiento. Por eso el recargo va aquí.
  if (passPenalty) movements.exclusionAreasStep.push(passPenalty);
  const isLiquidAt = (x: number, y: number, z: number): boolean => {
    const block = bot.blockAt(new Vec3(x, y, z));
    return block !== null && isLiquidBlock({ name: block.name, properties: block.getProperties() });
  };
  movements.exclusionAreasStep.push((block) => waterPenalty(block.position, isLiquidAt));
  return movements;
}
