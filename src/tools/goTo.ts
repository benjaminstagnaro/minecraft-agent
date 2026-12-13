import pathfinderPkg from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { z } from 'zod';
import { gotoGoal, isAbortError } from './abort.js';
import type { Tool } from './types.js';

const { goals } = pathfinderPkg;

/** Más lejos, el mundo puede no estar cargado alrededor del bot. */
const MAX_DISTANCE = 128;

const input = z.object({
  x: z.number().int(),
  y: z.number().int(),
  z: z.number().int(),
  range: z
    .number()
    .int()
    .min(0)
    .max(10)
    .optional()
    .describe('A cuántos bloques del punto basta llegar (por defecto 1)'),
});

export const goToTool: Tool<typeof input> = {
  name: 'go_to',
  description:
    'Camina hasta una posición (x, y, z) sin romper nada en el camino. Úsala para ir a un ' +
    'lugar concreto: junto a un bloque, a un punto que te indiquen o cerca de algo que viste ' +
    'con look_around. Para ir donde está el jugador, usa come_to_player.',
  input,
  timeoutMs: 90_000,
  async run({ bot, signal }, args) {
    const range = args.range ?? 1;
    const distance = bot.entity.position.distanceTo(new Vec3(args.x, args.y, args.z));
    if (distance > MAX_DISTANCE) {
      return {
        ok: false,
        message: `Ese punto está muy lejos (${distance.toFixed(0)} bloques; máximo ${MAX_DISTANCE}).`,
      };
    }
    try {
      await gotoGoal(bot, new goals.GoalNear(args.x, args.y, args.z, range), signal, 60_000);
    } catch (error) {
      if (isAbortError(error)) throw error;
      const now = bot.entity.position;
      const left = Math.hypot(now.x - args.x, now.y - args.y, now.z - args.z);
      return {
        ok: false,
        message:
          `No encontré un camino hasta (${args.x}, ${args.y}, ${args.z}): quedé a ` +
          `${left.toFixed(0)} bloques (puede estar encerrado, en el aire o tras una puerta).`,
      };
    }
    return { ok: true, message: `Llegué a (${args.x}, ${args.y}, ${args.z}).` };
  },
};
