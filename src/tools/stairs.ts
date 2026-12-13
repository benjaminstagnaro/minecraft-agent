import pathfinderPkg from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { isLiquidBlock } from '../bot/pathing.js';
import { digBlock, gotoGoal, isAbortError, throwIfAborted, wait } from './abort.js';
import type { ToolContext } from './types.js';

const { goals } = pathfinderPkg;

/**
 * Bajar a buscar piedra (o minerales) cavando una escalera, como un jugador: casi nunca está a
 * la vista. Benjamín pidió un pico de piedra en una zona sin piedra alcanzable y el bot solo
 * daba vueltas buscándola. Antes picaba la piedra enterrada A TRAVÉS de la tierra y los
 * adoquines quedaban atrapados; con la escalera el bot baja de verdad y lo recoge al pisarlo.
 *
 * Cada escalón: avanzar 1 y bajar 1, con 3 bloques despejados (cabeza al pasar, cabeza al
 * llegar y pies). Nunca cava en línea recta hacia abajo.
 */

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** Lo que hay en una celda, para planificar sin depender de mineflayer (y testearlo). */
export interface Cell {
  name: string;
  /** Sólido (hay que picarlo para pasar / sirve de piso). */
  solid: boolean;
  liquid: boolean;
}

export type CellLookup = (x: number, y: number, z: number) => Cell | undefined;

/** Terreno natural del subsuelo: lo único que la escalera puede picar (nunca construcciones). */
const NATURAL_UNDERGROUND = new Set([
  'grass_block',
  'dirt',
  'coarse_dirt',
  'podzol',
  'rooted_dirt',
  'mycelium',
  'mud',
  'clay',
  'moss_block',
  'stone',
  'andesite',
  'diorite',
  'granite',
  'tuff',
  'calcite',
  'deepslate',
  'dripstone_block',
  'gravel',
  'sand',
  'red_sand',
  'sandstone',
  'red_sandstone',
  'terracotta',
  'snow_block',
  'powder_snow',
]);

export function isNaturalUnderground(name: string): boolean {
  return NATURAL_UNDERGROUND.has(name) || name.endsWith('_ore');
}

/** Lo que se busca bajo tierra: para esto (y solo esto) vale la pena cavar una escalera. */
const FOUND_UNDERGROUND = new Set([
  'stone',
  'cobblestone',
  'deepslate',
  'cobbled_deepslate',
  'andesite',
  'diorite',
  'granite',
  'tuff',
  'calcite',
]);

export function isFoundUnderground(name: string): boolean {
  return FOUND_UNDERGROUND.has(name) || name.endsWith('_ore');
}

/** Bloques que caen si se les quita el apoyo (se le caerían encima al bot). */
const FALLING = new Set(['gravel', 'sand', 'red_sand', 'suspicious_sand', 'suspicious_gravel']);

const FACES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

export const DIRECTIONS = [
  { x: 1, z: 0, name: 'el este' },
  { x: -1, z: 0, name: 'el oeste' },
  { x: 0, z: 1, name: 'el sur' },
  { x: 0, z: -1, name: 'el norte' },
] as const;

export type Direction = (typeof DIRECTIONS)[number];

export interface StairStep {
  /** Bloques a picar en este escalón (de arriba hacia abajo). */
  dig: Point[];
  /** Dónde quedan los pies después de bajar. */
  feet: Point;
  /** Cuántos de los bloques picados son lo que se busca (ej: piedra). */
  targets: number;
}

export interface StairPlan {
  steps: StairStep[];
  /** Por qué no se puede seguir más allá del último escalón (si se cortó antes del máximo). */
  stop?: string;
}

/**
 * Planifica hasta `maxSteps` escalones desde `start` (pies) hacia `dir`. Se corta en el primer
 * escalón inseguro, con el motivo: agua o lava, un hueco debajo, grava o arena encima, o algo
 * que no es terreno natural.
 */
export function planStairs(
  start: Point,
  dir: { x: number; z: number },
  maxSteps: number,
  at: CellLookup,
  isTarget: (name: string) => boolean,
): StairPlan {
  const steps: StairStep[] = [];
  let feet = start;
  for (let i = 0; i < maxSteps; i++) {
    const x = feet.x + dir.x;
    const z = feet.z + dir.z;
    const cells = [
      { x, y: feet.y + 1, z },
      { x, y: feet.y, z },
      { x, y: feet.y - 1, z },
    ];
    const dig: Point[] = [];
    let targets = 0;
    for (const cell of cells) {
      const block = at(cell.x, cell.y, cell.z);
      if (!block) return { steps, stop: 'no sé qué hay más adelante (esa zona no está cargada)' };
      if (block.liquid) return { steps, stop: 'hay agua o lava en el camino' };
      if (!block.solid) continue; // aire, pasto, flores: nada que picar
      if (!isNaturalUnderground(block.name)) {
        return {
          steps,
          stop: `hay ${block.name} en el camino (no es terreno natural: no lo pico)`,
        };
      }
      for (const [dx, dy, dz] of FACES) {
        if (at(cell.x + dx, cell.y + dy, cell.z + dz)?.liquid) {
          return { steps, stop: 'hay agua o lava al lado: se inundaría' };
        }
      }
      dig.push(cell);
      if (isTarget(block.name)) targets++;
    }
    // Si pica el bloque de más arriba, lo que tenga encima no puede ser algo que se caiga.
    const above = at(x, feet.y + 2, z);
    if (dig.some((c) => c.y === feet.y + 1) && above && FALLING.has(above.name)) {
      return { steps, stop: 'hay grava o arena encima que se me caería' };
    }
    const floor = at(x, feet.y - 2, z);
    if (!floor || !floor.solid || floor.liquid) {
      return { steps, stop: 'debajo hay un hueco o una cueva: no bajo a ciegas' };
    }
    const next = { x, y: feet.y - 1, z };
    steps.push({ dig, feet: next, targets });
    feet = next;
  }
  return { steps };
}

/** Cuántos escalones hasta el primero que tiene lo buscado (Infinity si ninguno). */
function stepsToTarget(plan: StairPlan): number {
  const index = plan.steps.findIndex((s) => s.targets > 0);
  return index === -1 ? Infinity : index + 1;
}

/**
 * Elige la dirección que llega antes a lo buscado sin peligros; a igualdad, la que da más
 * bloques buscados y después la más larga. `undefined` si ninguna llega: con el motivo.
 */
export function chooseStairs(
  start: Point,
  maxSteps: number,
  at: CellLookup,
  isTarget: (name: string) => boolean,
): { dir: Direction; plan: StairPlan } | { reason: string } {
  const options = DIRECTIONS.map((dir) => ({
    dir,
    plan: planStairs(start, dir, maxSteps, at, isTarget),
  }));
  const total = (p: StairPlan): number => p.steps.reduce((sum, s) => sum + s.targets, 0);
  const reaching = options
    .filter((o) => stepsToTarget(o.plan) !== Infinity)
    .sort(
      (a, b) =>
        stepsToTarget(a.plan) - stepsToTarget(b.plan) ||
        total(b.plan) - total(a.plan) ||
        b.plan.steps.length - a.plan.steps.length,
    );
  if (reaching[0]) return reaching[0];
  const longest = [...options].sort((a, b) => b.plan.steps.length - a.plan.steps.length)[0];
  return {
    reason: longest?.plan.stop
      ? `no encontré un camino seguro hacia abajo: ${longest.plan.stop}`
      : `no hay lo que busco a menos de ${maxSteps} escalones`,
  };
}

export interface StairsResult {
  /** Escalones bajados. */
  steps: number;
  /** Por qué se detuvo antes de conseguir lo pedido (si fue así). */
  stop?: string;
  /** ¿Volvió arriba por la escalera? */
  returned: boolean;
}

/**
 * Cava la escalera hasta que `done()` (ej: ya juntó lo pedido), se acabe lo seguro o se llegue
 * a `maxSteps`. Lo picado cae en la escalera y lo recoge al pisarlo. Al final sube de vuelta.
 */
export async function digStairsDown(
  ctx: ToolContext,
  options: { isTarget: (name: string) => boolean; done: () => boolean; maxSteps: number },
): Promise<StairsResult> {
  const { bot, signal, log } = ctx;
  const at: CellLookup = (x, y, z) => {
    const block = bot.blockAt(new Vec3(x, y, z));
    if (!block) return undefined;
    const liquid = isLiquidBlock({ name: block.name, properties: block.getProperties() });
    return { name: block.name, solid: !liquid && block.boundingBox === 'block', liquid };
  };

  // Partir parado en el suelo, en una celda entera.
  for (let i = 0; i < 30 && !bot.entity.onGround; i++) await wait(100, signal);
  const start = bot.entity.position.floored();
  const choice = chooseStairs(start, options.maxSteps, at, options.isTarget);
  if ('reason' in choice) return { steps: 0, stop: choice.reason, returned: true };
  const { dir } = choice;
  log.info(
    `Cavo una escalera hacia ${dir.name} (lo que busco está a ` +
      `${stepsToTarget(choice.plan)} escalones)`,
  );

  let feet: Point = start;
  let steps = 0;
  let stop: string | undefined;
  try {
    while (steps < options.maxSteps && !options.done()) {
      throwIfAborted(signal);
      const plan = planStairs(feet, dir, 1, at, options.isTarget);
      const step = plan.steps[0];
      if (!step) {
        stop = plan.stop;
        break;
      }
      // Picar (y repicar si cayó algo: grava de más arriba, por ejemplo).
      for (let tries = 0; tries < 3; tries++) {
        let dug = false;
        for (const p of step.dig) {
          const block = bot.blockAt(new Vec3(p.x, p.y, p.z));
          if (!block || block.boundingBox !== 'block') continue;
          const tool = bot.pathfinder.bestHarvestTool(block);
          if (tool) await bot.equip(tool, 'hand');
          await digBlock(bot, block, signal);
          dug = true;
        }
        if (!dug) break;
      }
      const { x, y, z } = step.feet;
      await gotoGoal(bot, new goals.GoalBlock(x, y, z), signal, 10_000);
      await wait(250, signal); // recoger lo que cayó en el escalón
      feet = step.feet;
      steps++;
    }
  } catch (error) {
    if (isAbortError(error)) throw error;
    stop = `no pude seguir cavando (${error instanceof Error ? error.message : String(error)})`;
  }

  // Subir por la misma escalera (no quedarse bajo tierra).
  let returned = steps === 0;
  if (steps > 0) {
    try {
      await gotoGoal(bot, new goals.GoalBlock(start.x, start.y, start.z), signal, 30_000);
      returned = true;
    } catch (error) {
      if (isAbortError(error)) throw error;
      log.warn('No pude volver a subir por la escalera', error);
    }
  }
  return { steps, stop, returned };
}
