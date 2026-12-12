/**
 * Prueba de humo: picar piedra y grava como un jugador (end-to-end, en el servidor real).
 * Sale de la prueba de Benjamín en el juego (2026-12-11):
 *   - "hazme un pico de piedra": picó piedra ENTERRADA bajo la tierra y los adoquines quedaron
 *     atrapados en el hueco (él tuvo que desenterrarlos).
 *   - "rompe grava hasta un pedernal": se fue a la grava del fondo de un lago, se inundó y casi
 *     se ahoga.
 *
 * El probador arma (por RCON) una arena en el cielo, sobre donde está el agente:
 *   A. Piedra enterrada (rodeada de tierra) justo bajo el agente, y una roca a la vista más lejos.
 *      "junta 3 piedra" → usa la roca y no toca lo enterrado.
 *   B. Un estanque con grava en el fondo (bajo 3 bloques de agua) al lado del agente, y grava
 *      seca más lejos. "junta 3 grava" → usa la seca; el estanque queda intacto y el agente no
 *      se moja ni pierde vida.
 * Al terminar borra la arena y los ítems sueltos.
 *
 * Requisitos: servidor encendido y agente conectado. Mejor con la IA apagada (si un comando
 * fijo falla, se lo pasaría a Claude): ANTHROPIC_API_KEY= node --import tsx src/index.ts
 * Uso: npm run smoke:mine
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { Bot } from 'mineflayer';
import { loadConfig } from '../src/config.js';
import { ENV_FILE } from './lib/paths.js';
import { rconCommand, readRconOptions, type RconOptions } from './lib/rcon.js';
import {
  connectTester,
  countItems,
  finish,
  HealthWatch,
  rconExpect,
  record,
  TESTER_NAME,
  waitFor,
  waitForAgentChat,
} from './lib/smoke.js';

const ARENA_Y = 200;
const HALF = 12;
const FILLED = /filled|rellen/i;

type Box = [number, number, number, number, number, number];

const box = ([x1, y1, z1, x2, y2, z2]: Box): string => `${x1} ${y1} ${z1} ${x2} ${y2} ${z2}`;

/**
 * Cuántos bloques `block` hay en la caja. No hay un comando para contar: se cambian por un
 * marcador (el `fill` dice cuántos cambió) y se devuelven a como estaban.
 */
async function countBlocks(rcon: RconOptions, region: Box, block: string): Promise<number> {
  const marker = 'minecraft:glass';
  const response = await rconCommand(rcon, `fill ${box(region)} ${marker} replace ${block}`);
  const match = /(\d+)/.exec(response);
  const count = match ? Number(match[1]) : 0;
  if (count > 0) await rconCommand(rcon, `fill ${box(region)} ${block} replace ${marker}`);
  return count;
}

interface Arena {
  ox: number;
  oz: number;
  buriedStone: Box;
  poolGravel: Box;
}

async function buildArena(rcon: RconOptions, ox: number, oz: number): Promise<Arena> {
  const y = ARENA_Y;
  const [x1, x2, z1, z2] = [ox - HALF, ox + HALF, oz - HALF, oz + HALF];
  await rconExpect(rcon, `fill ${x1} ${y - 6} ${z1} ${x2} ${y + 8} ${z2} air`, /./);
  await rconExpect(rcon, `fill ${x1} ${y} ${z1} ${x2} ${y} ${z2} grass_block`, FILLED);
  for (const [ax, az, bx, bz] of [
    [x1, z1, x2, z1],
    [x1, z2, x2, z2],
    [x1, z1, x1, z2],
    [x2, z1, x2, z2],
  ] as const) {
    await rconExpect(rcon, `fill ${ax} ${y + 1} ${az} ${bx} ${y + 2} ${bz} glass`, FILLED);
  }

  // A. Piedra enterrada: un bloque de piedra rodeado de tierra por todos lados, bajo el piso.
  await rconExpect(
    rcon,
    `fill ${box([ox - 10, y - 5, oz - 4, ox - 2, y - 1, oz + 4])} dirt`,
    FILLED,
  );
  const buriedStone: Box = [ox - 9, y - 4, oz - 3, ox - 3, y - 2, oz + 3];
  await rconExpect(rcon, `fill ${box(buriedStone)} stone`, FILLED);
  // Roca a la vista, más lejos que la piedra enterrada.
  await rconExpect(
    rcon,
    `fill ${box([ox + 6, y + 1, oz - 4, ox + 7, y + 2, oz - 3])} stone`,
    FILLED,
  );

  // B. Estanque: cuenco de tierra, 3 bloques de agua y grava en el fondo.
  await rconExpect(
    rcon,
    `fill ${box([ox - 4, y - 4, oz + 4, ox + 4, y - 1, oz + 10])} dirt`,
    FILLED,
  );
  await rconExpect(rcon, `fill ${box([ox - 3, y - 2, oz + 5, ox + 3, y, oz + 9])} water`, FILLED);
  const poolGravel: Box = [ox - 3, y - 3, oz + 5, ox + 3, y - 3, oz + 9];
  await rconExpect(rcon, `fill ${box(poolGravel)} gravel`, FILLED);
  // Grava seca, más lejos que la del fondo.
  await rconExpect(
    rcon,
    `fill ${box([ox + 7, y + 1, oz + 7, ox + 10, y + 1, oz + 7])} gravel`,
    FILLED,
  );

  return { ox, oz, buriedStone, poolGravel };
}

async function removeArena(rcon: RconOptions, { ox, oz }: Arena): Promise<void> {
  const y = ARENA_Y;
  const [x1, z1] = [ox - HALF, oz - HALF];
  await rconCommand(rcon, `fill ${x1} ${y - 6} ${z1} ${ox + HALF} ${y + 8} ${oz + HALF} air`);
  await rconCommand(
    rcon,
    `kill @e[type=minecraft:item,x=${x1},y=${y - 8},z=${z1},dx=${2 * HALF},dy=20,dz=${2 * HALF}]`,
  );
}

/** Manda una orden y espera la respuesta final del agente. */
async function order(
  bot: Bot,
  agentName: string,
  message: string,
  timeoutMs: number,
): Promise<string | null> {
  const reply = waitForAgentChat(bot, agentName, /listo|junté|no |rompí|detenido/i, timeoutMs);
  bot.chat(message);
  return reply;
}

async function main(): Promise<void> {
  const config = loadConfig(ENV_FILE);
  const agentName = config.bot.name;
  const rcon = readRconOptions();
  const bot = await connectTester(config);

  await rconCommand(rcon, `tp ${TESTER_NAME} ${agentName}`);
  await waitFor(() => bot.players[agentName]?.entity !== undefined, 10_000);
  const home = bot.players[agentName]?.entity?.position.clone();
  if (!home) throw new Error(`No veo la entidad de ${agentName}.`);

  console.log(`Armando arena en (${Math.floor(home.x)}, ${ARENA_Y}, ${Math.floor(home.z)})...`);
  await rconCommand(rcon, 'time set day');
  const arena = await buildArena(rcon, Math.floor(home.x), Math.floor(home.z));
  const { ox, oz } = arena;
  const y = ARENA_Y;
  const buriedBefore = await countBlocks(rcon, arena.buriedStone, 'minecraft:stone');
  const poolBefore = await countBlocks(rcon, arena.poolGravel, 'minecraft:gravel');

  try {
    await rconCommand(rcon, `tp ${TESTER_NAME} ${ox + 0.5} ${y + 1} ${oz - 8.5}`);

    // ── A. Piedra: la roca a la vista, no la enterrada ─────────────────────────
    await rconCommand(rcon, `clear ${agentName}`);
    await rconCommand(rcon, `give ${agentName} wooden_pickaxe`);
    await rconCommand(rcon, `tp ${agentName} ${ox - 5.5} ${y + 1} ${oz + 0.5}`);
    await sleep(2500);
    let started = Date.now();
    const stoneReply = await order(bot, agentName, '@bot junta 3 piedra', 120_000);
    let seconds = ((Date.now() - started) / 1000).toFixed(0);
    const cobble = await countItems(rcon, agentName, 'minecraft:cobblestone');
    const buriedAfter = await countBlocks(rcon, arena.buriedStone, 'minecraft:stone');
    record(
      'Junta piedra a la vista',
      stoneReply !== null && /^listo/i.test(stoneReply) && cobble >= 3,
      `respondió "${stoneReply ?? 'nada'}" en ${seconds} s; tiene ${cobble} adoquines`,
    );
    record(
      'No pica piedra enterrada',
      buriedAfter === buriedBefore,
      `piedra enterrada: ${buriedBefore} antes, ${buriedAfter} después`,
    );

    // ── B. Grava: la seca, nunca la del fondo del estanque ─────────────────────
    await rconCommand(rcon, `clear ${agentName}`);
    await rconCommand(rcon, `tp ${agentName} ${ox + 0.5} ${y + 1} ${oz + 3.5}`);
    await sleep(2500);
    const health = new HealthWatch(rcon, agentName);
    await health.begin();
    started = Date.now();
    const gravelReply = await order(bot, agentName, '@bot junta 3 grava', 120_000);
    seconds = ((Date.now() - started) / 1000).toFixed(0);
    health.end();
    const gravel = await countItems(rcon, agentName, 'minecraft:gravel');
    const poolAfter = await countBlocks(rcon, arena.poolGravel, 'minecraft:gravel');
    const feet = bot.players[agentName]?.entity?.position.floored();
    const wet = feet ? (bot.blockAt(feet)?.name ?? '?') : '?';
    record(
      'Junta grava seca',
      gravelReply !== null && /^listo/i.test(gravelReply) && gravel >= 3,
      `respondió "${gravelReply ?? 'nada'}" en ${seconds} s; tiene ${gravel} de grava`,
    );
    record(
      'No pica grava bajo el agua',
      poolAfter === poolBefore,
      `grava del fondo: ${poolBefore} antes, ${poolAfter} después`,
    );
    record(
      'No se moja ni se lastima',
      wet !== 'water' && health.start !== undefined && health.min >= health.start,
      `vida al inicio ${health.start ?? '?'}, mínima ${health.min}; al final pisa: ${wet}`,
    );
  } finally {
    bot.chat('@bot para');
    await sleep(500);
    await rconCommand(rcon, `tp ${agentName} ${home.x} ${home.y} ${home.z}`);
    await rconCommand(rcon, `tp ${TESTER_NAME} ${home.x} ${home.y} ${home.z}`);
    await sleep(500);
    await removeArena(rcon, arena);
    console.log('Arena borrada; agente devuelto a su posición.');
    bot.quit('Prueba terminada');
  }
}

main()
  .catch((error: unknown) => {
    record('Prueba', false, error instanceof Error ? error.message : String(error));
  })
  .finally(finish);
