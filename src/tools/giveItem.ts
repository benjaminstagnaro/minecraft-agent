import pathfinderPkg from 'mineflayer-pathfinder';
import { z } from 'zod';
import { spanishName } from '../bot/names.js';
import { gotoGoal, isAbortError, throwIfAborted, wait } from './abort.js';
import type { Tool } from './types.js';

const { goals } = pathfinderPkg;

/** Cuánto esperar a que el jugador recoja lo que le tiró (lo tirado no se recoge en 2 s). */
const PICKUP_WAIT_MS = 5_000;
/** Si ya está a esta distancia del jugador, no camina. */
const NEAR_ENOUGH = 2;
/** Después de tirarlo, alejarse a esta distancia (un jugador recoge a ~1 bloque). */
const STEP_AWAY = 3;

const input = z.object({
  item: z.string().min(1).describe('ID del ítem a entregar, ej: "stone_pickaxe"'),
  count: z.number().int().min(1).max(2304).optional().describe('Cuántos (por defecto 1)'),
  player: z
    .string()
    .min(1)
    .describe('Nombre del jugador que lo recibe (normalmente el que te habló)'),
});

/**
 * Entregarle algo a un jugador, como lo haría otro jugador: acercarse y tirárselo. Benjamín
 * pidió "entrégame el pico de piedra que hiciste" y el bot no tenía cómo.
 */
export const giveItemTool: Tool<typeof input> = {
  name: 'give_item',
  description:
    'Le entrega un ítem de tu inventario a un jugador: camina hasta él y se lo tira para que lo ' +
    'recoja. Úsala si te piden "dámelo", "pásame", "entrégame" o "tíramelo".',
  input,
  timeoutMs: 60_000,
  async run({ bot, signal, log }, args) {
    const item = bot.registry.itemsByName[args.item];
    if (!item) return { ok: false, message: `No conozco el ítem: ${args.item}.` };
    const name = spanishName(item.name);
    const have = bot.inventory.count(item.id, null);
    if (have === 0) return { ok: false, message: `No tengo ${name}.` };
    const want = args.count ?? 1;
    const count = Math.min(want, have);
    if (!bot.players[args.player]?.entity) {
      return { ok: false, message: `No veo a ${args.player}: está muy lejos.` };
    }

    // Pegado a él (a 1 bloque): un jugador recoge lo que cae a ~1 bloque de su cuerpo. Desde 2
    // bloques el ítem quedaba en el suelo (pasó en smoke:agent). Si ya está al lado, no camina.
    const p = bot.players[args.player]!.entity.position;
    if (p.distanceTo(bot.entity.position) > NEAR_ENOUGH) {
      try {
        await gotoGoal(bot, new goals.GoalNear(p.x, p.y, p.z, 1), signal, 30_000);
      } catch (error) {
        if (isAbortError(error)) throw error;
        // Justo después de poner una mesa de crafteo daba "No path" al instante (aún se estaba
        // acomodando); medio segundo después sí llegaba. Un reintento, con más margen.
        log.debug(`Primer intento de llegar donde ${args.player} falló`, error);
        await wait(500, signal);
        try {
          const again = bot.players[args.player]?.entity.position ?? p;
          await gotoGoal(bot, new goals.GoalNear(again.x, again.y, again.z, 2), signal, 30_000);
        } catch (retryError) {
          if (isAbortError(retryError)) throw retryError;
          log.warn(`No llegué donde ${args.player}`, retryError);
          return { ok: false, message: `No logré llegar donde ${args.player} para darle ${name}.` };
        }
      }
    }
    throwIfAborted(signal);
    const target = bot.players[args.player]?.entity;
    if (!target) return { ok: false, message: `Perdí de vista a ${args.player}.` };

    // ¿Lo recogió? (si no, quedó en el suelo y hay que decirlo)
    let pickedUp = false;
    const onCollect = (collector: { id: number }): void => {
      if (collector.id === target.id) pickedUp = true;
    };
    bot.on('playerCollect', onCollect);
    try {
      // A los pies: el ítem sale de los ojos y cae justo donde está parado.
      await bot.lookAt(target.position.offset(0, 0.2, 0), true);
      // lookAt solo gira la cabeza localmente; la mirada llega al servidor en el próximo tick.
      // Sin esperar, el servidor lanzaba el ítem hacia donde miraba ANTES y no le llegaba.
      await bot.waitForTicks(2);
      await bot.toss(item.id, null, count);
      // Alejarse unos pasos (lo tirado no se puede recoger en 2 s): si no, a veces el propio bot,
      // que está igual de cerca, lo volvía a recoger. Con el pathfinder, no a ciegas hacia atrás.
      const at = target.position;
      await gotoGoal(
        bot,
        new goals.GoalInvert(new goals.GoalNear(at.x, at.y, at.z, STEP_AWAY)),
        signal,
        3_000,
      ).catch((error: unknown) => {
        if (isAbortError(error)) throw error;
      });
      const deadline = Date.now() + PICKUP_WAIT_MS;
      while (!pickedUp && Date.now() < deadline) await wait(100, signal);
    } finally {
      bot.off('playerCollect', onCollect);
    }

    const given = have - bot.inventory.count(item.id, null);
    if (given <= 0) {
      return {
        ok: false,
        message: `Intenté tirarle ${name} a ${args.player}, pero sigue conmigo.`,
      };
    }
    const short = want > have ? ` (solo tenía ${have})` : '';
    return pickedUp
      ? { ok: true, message: `Le di ${given} ${name} a ${args.player}${short}.`, data: { given } }
      : {
          ok: true,
          message: `Le tiré ${given} ${name} a ${args.player}${short}, pero quedó en el suelo junto a él.`,
          data: { given, onGround: true },
        };
  },
};
