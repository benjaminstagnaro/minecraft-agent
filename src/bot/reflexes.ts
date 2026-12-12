import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import type { Logger } from '../logger.js';
import { isLiquidBlock } from './pathing.js';

/** Altura de los ojos de un jugador sobre sus pies. */
const EYE_HEIGHT = 1.62;

/** ¿Tiene la cabeza (los ojos) dentro de un líquido? `feet` = posición exacta de los pies. */
export function headSubmerged(
  feet: { x: number; y: number; z: number },
  isLiquidAt: (x: number, y: number, z: number) => boolean,
): boolean {
  return isLiquidAt(Math.floor(feet.x), Math.floor(feet.y + EYE_HEIGHT), Math.floor(feet.z));
}

/**
 * Reflejo anti-ahogo, siempre activo (como un jugador, que sale a respirar sin pensarlo): con
 * la cabeza bajo el agua y sin que el pathfinder lo esté moviendo, nada hacia arriba.
 *
 * Mientras sigue una ruta, el pathfinder ya nada solo. El problema era quieto: tras un "para"
 * en un lago se quedó en el fondo y recibió daño 5 veces seguidas (lo vio Benjamín).
 * Solo suelta el salto si fue el reflejo quien lo apretó: no interfiere con otros movimientos.
 */
export function installDrowningReflex(bot: Bot, log: Logger): () => void {
  let swimming = false;
  // Al flotar sube y baja en la superficie: avisar en el log solo una vez cada tanto.
  let loggedAt = -Infinity;
  const isLiquidAt = (x: number, y: number, z: number): boolean => {
    const block = bot.blockAt(new Vec3(x, y, z));
    return block !== null && isLiquidBlock({ name: block.name, properties: block.getProperties() });
  };

  const onTick = (): void => {
    const moving = bot.pathfinder.isMoving();
    const want = !moving && headSubmerged(bot.entity.position, isLiquidAt);
    if (want === swimming) return;
    swimming = want;
    bot.setControlState('jump', want);
    if (want && Date.now() - loggedAt > 10_000) {
      loggedAt = Date.now();
      log.info('Tengo la cabeza bajo el agua: subo a respirar');
    }
  };

  bot.on('physicsTick', onTick);
  return () => {
    bot.off('physicsTick', onTick);
    if (swimming) bot.setControlState('jump', false);
  };
}
