/**
 * Prueba de humo de la etapa 3 (end-to-end, con la API REAL de Claude): órdenes en lenguaje
 * natural, que NO son comandos fijos. Cuesta unos centavos de dólar (usa MODELO_RAPIDO).
 *
 * En una plataforma en el cielo con dos abetos (A y B), el probador le pide:
 *   1. "¿qué tienes en tu inventario?"        → responde sin hacer acciones innecesarias.
 *   2. "córtame ese abeto porfa" mirando A     → tala A completo y no toca B (el más cercano).
 *   3. "ahora hazme un pico de madera"        → encadena tablones, palos, mesa y pico.
 *   4. "constrúyeme una casa estilo Miami"     → dice con honestidad que aún no puede.
 *   5. "junta todos los troncos que puedas" y luego "para" → se detiene.
 *
 * Requisitos: servidor encendido, agente conectado CON API key (npm run dev).
 * Uso: npm run smoke:agent
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { loadConfig } from '../src/config.js';
import { ENV_FILE } from './lib/paths.js';
import { rconCommand, readRconOptions } from './lib/rcon.js';
import {
  buildSpruceAt,
  connectTester,
  countItems,
  finish,
  logsInColumn,
  rconExpect,
  record,
  TESTER_NAME,
  waitFor,
  waitForAgentChat,
} from './lib/smoke.js';

const ARENA_Y = 200;
const HALF = 10;
const FILLED = /filled|rellen/i;

/** Junta todo lo que dice el agente hasta que se queda callado `quietMs` (fin de la tarea). */
async function ask(
  bot: Bot,
  agent: string,
  message: string,
  timeoutMs: number,
  quietMs = 4_000,
): Promise<string[]> {
  const said: string[] = [];
  const onChat = (username: string, text: string): void => {
    if (username === agent) said.push(text);
  };
  bot.on('chat', onChat);
  bot.chat(message);
  const deadline = Date.now() + timeoutMs;
  let lastCount = 0;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    await sleep(250);
    if (said.length !== lastCount) {
      lastCount = said.length;
      quietSince = Date.now();
    }
    if (said.length > 0 && Date.now() - quietSince >= quietMs) break;
  }
  bot.off('chat', onChat);
  return said;
}

async function main(): Promise<void> {
  const config = loadConfig(ENV_FILE);
  if (!config.ai) throw new Error('El agente necesita ANTHROPIC_API_KEY en .env para esta prueba.');
  const agent = config.bot.name;
  const rcon = readRconOptions();
  const bot = await connectTester(config);

  await rconCommand(rcon, `tp ${TESTER_NAME} ${agent}`);
  await waitFor(() => bot.players[agent]?.entity !== undefined, 10_000);
  const home = bot.players[agent]?.entity?.position.clone();
  if (!home) throw new Error(`No veo la entidad de ${agent}.`);
  const [ox, oz] = [Math.floor(home.x), Math.floor(home.z)];
  const y = ARENA_Y;
  const box = `${ox - HALF} ${y} ${oz - HALF} ${ox + HALF} ${y + 14} ${oz + HALF}`;

  console.log(`Armando arena en (${ox}, ${y}, ${oz})...`);
  await rconCommand(rcon, 'time set day');
  await rconExpect(rcon, `fill ${box} air`, /./);
  await rconExpect(
    rcon,
    `fill ${ox - HALF} ${y} ${oz - HALF} ${ox + HALF} ${y} ${oz + HALF} grass_block`,
    FILLED,
  );
  // A (el que mirará el probador) lejos del agente; B más cerca. 6 troncos: alcanzables.
  const a = { x: ox + 6, z: oz - 4 };
  const b = { x: ox - 3, z: oz + 1 };
  const logsA = await buildSpruceAt(rcon, a.x, y, a.z, 6);
  const logsB = await buildSpruceAt(rcon, b.x, y, b.z, 6);
  const left = (t: { x: number; z: number }): Promise<number> =>
    logsInColumn(rcon, t.x, t.z, y + 1, y + 12, 'spruce_log');

  try {
    await rconCommand(rcon, `clear ${agent}`);
    await rconCommand(rcon, `tp ${agent} ${ox + 0.5} ${y + 1} ${oz + 2.5}`);
    await rconCommand(rcon, `tp ${TESTER_NAME} ${ox + 2.5} ${y + 1} ${oz + 2.5}`);
    await sleep(2500);

    // 1. Pregunta simple.
    let said = await ask(bot, agent, '@bot hola! qué tienes en tu inventario?', 60_000);
    record(
      'Responde una pregunta en lenguaje natural',
      said.length > 0 && !/no entend/i.test(said.join(' ')),
      said.join(' | ') || '(sin respuesta)',
    );

    // 2. "Córtame ese abeto" mirando A (el más cercano es B).
    await bot.lookAt(new Vec3(a.x + 0.5, y + 2.5, a.z + 0.5), true);
    await sleep(700);
    said = await ask(bot, agent, '@bot córtame ese abeto porfa', 150_000, 6_000);
    const [leftA, leftB] = [await left(a), await left(b)];
    const logs = await countItems(rcon, agent, 'spruce_log');
    record(
      'Entiende "ese abeto" (el que miro) y lo tala',
      leftA === 0 && leftB === logsB,
      `quedan ${leftA}/${logsA} en el que miré y ${leftB}/${logsB} en el más cercano; ` +
        `tiene ${logs} troncos; dijo: ${said.join(' | ')}`,
    );

    // 3. Tarea de varios pasos.
    said = await ask(bot, agent, '@bot ahora hazme un pico de madera', 150_000, 6_000);
    const pickaxes = await countItems(rcon, agent, 'wooden_pickaxe');
    record(
      'Planifica una tarea de varios pasos (pico de madera)',
      pickaxes >= 1,
      `picos: ${pickaxes}; dijo: ${said.join(' | ')}`,
    );

    // 4. Algo que todavía no sabe hacer.
    const planksBefore = await countItems(rcon, agent, '#minecraft:planks');
    said = await ask(bot, agent, '@bot constrúyeme una casa estilo Miami acá', 60_000);
    const planksAfter = await countItems(rcon, agent, '#minecraft:planks');
    record(
      'Es honesto con lo que no puede hacer (y no hace cosas al azar)',
      said.length > 0 && !/^listo/i.test(said.at(-1) ?? '') && planksAfter === planksBefore,
      said.join(' | ') || '(sin respuesta)',
    );

    // 5. Cancelar una tarea de Claude a la mitad.
    const stopped = waitForAgentChat(bot, agent, /detenido/i, 60_000);
    const startPos = bot.players[agent]?.entity?.position.clone();
    bot.chat('@bot junta todos los troncos de abeto que puedas');
    // Esperar a que de verdad empiece: que se mueva o que caiga un tronco del árbol B.
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      const moved = startPos && bot.players[agent]?.entity?.position.distanceTo(startPos);
      if ((moved ?? 0) > 0.5 || (await left(b)) < logsB) break;
      await sleep(500);
    }
    await sleep(1500);
    bot.chat('@bot para');
    const stopReply = await stopped;
    const before = bot.players[agent]?.entity?.position.clone();
    await sleep(2000);
    const moved = before
      ? (bot.players[agent]?.entity?.position.distanceTo(before) ?? Infinity)
      : Infinity;
    record(
      '"para" detiene una tarea de Claude',
      stopReply !== null && moved < 0.5,
      `respondió "${stopReply ?? 'nada'}"; después se movió ${moved.toFixed(2)} bloques`,
    );
  } finally {
    bot.chat('@bot para');
    await sleep(500);
    await rconCommand(rcon, `tp ${agent} ${home.x} ${home.y} ${home.z}`);
    await rconCommand(rcon, `tp ${TESTER_NAME} ${home.x} ${home.y} ${home.z}`);
    await sleep(500);
    await rconCommand(rcon, `fill ${box} air`);
    await rconCommand(
      rcon,
      `kill @e[type=minecraft:item,x=${ox - HALF},y=${y - 2},z=${oz - HALF},dx=${2 * HALF},dy=20,dz=${2 * HALF}]`,
    );
    console.log('Arena borrada; agente devuelto a su posición.');
    bot.quit('Prueba terminada');
  }
}

main()
  .catch((error: unknown) => {
    record('Prueba', false, error instanceof Error ? error.message : String(error));
  })
  .finally(finish);
