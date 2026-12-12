/**
 * Prueba de humo de la etapa 3 (end-to-end, con la API REAL de Claude): órdenes en lenguaje
 * natural, que NO son comandos fijos. Cuesta unos centavos de dólar (usa MODELO_RAPIDO).
 *
 * En una plataforma en el cielo con tres abetos (A alto, B y C), el probador le pide:
 *   1. "¿qué tienes en tu inventario?"          → responde sin hacer acciones innecesarias.
 *   2. "córtame ese abeto porfa" mirando A       → tala lo que alcanza de A y no toca B.
 *   3. (le da tierra) "intenta alcanzar los troncos que te faltaron" → recuerda y termina A.
 *   4. (inventario vacío) "hazme un pico de madera" → el atajo falla, Claude tala y fabrica.
 *   5. "¿qué hay cerca mío?" con un yunque al lado → mira alrededor del jugador y lo nombra.
 *   6. "constrúyeme una casa estilo Miami"       → dice con honestidad que aún no puede.
 *   7. "rompe hojas de abeto"                     → sin tijeras no sueltan nada: se detiene solo.
 *   8. "junta todos los troncos que puedas" y luego "para" → se detiene.
 *   9. "rompe grava hasta que consigas un pedernal" → para al conseguirlo (no N gravas fijas).
 *  10. "pásame el pico de piedra" → camina hasta el probador y se lo tira (lo recoge).
 *  11. "ponte la espada de madera en la mano" → se la pone (el probador la ve).
 * Varios casos salen de lo que encontró Benjamín probando en el juego.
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
  const box = `${ox - HALF} ${y - 1} ${oz - HALF} ${ox + HALF} ${y + 14} ${oz + HALF}`;

  console.log(`Armando arena en (${ox}, ${y}, ${oz})...`);
  await rconCommand(rcon, 'time set day');
  await rconExpect(rcon, `fill ${box} air`, /./);
  // Piso de 2 capas: si Claude decide sacar tierra del suelo, no abre un hoyo al vacío.
  await rconExpect(
    rcon,
    `fill ${ox - HALF} ${y - 1} ${oz - HALF} ${ox + HALF} ${y - 1} ${oz + HALF} dirt`,
    FILLED,
  );
  await rconExpect(
    rcon,
    `fill ${ox - HALF} ${y} ${oz - HALF} ${ox + HALF} ${y} ${oz + HALF} grass_block`,
    FILLED,
  );
  // A: alto (la punta no se alcanza sin andamio), el que mirará el probador.
  // B: más cerca del agente (no debe tocarlo al pedir "ese abeto"). C: para las últimas fases.
  const a = { x: ox + 6, z: oz - 4 };
  const b = { x: ox - 3, z: oz + 1 };
  const c = { x: ox - 6, z: oz - 6 };
  const logsA = await buildSpruceAt(rcon, a.x, y, a.z, 9);
  const logsB = await buildSpruceAt(rcon, b.x, y, b.z, 6);
  await buildSpruceAt(rcon, c.x, y, c.z, 6);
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
      'Responde una pregunta en lenguaje natural (sin comentar su razonamiento)',
      // Una vez dijo "La situación ya lo dice, así que respondo directamente...": eso no va al chat.
      said.length > 0 && !/no entend|respondo|la situaci[oó]n/i.test(said.join(' ')),
      said.join(' | ') || '(sin respuesta)',
    );

    // 2. "Córtame ese abeto" mirando A (alto; el más cercano es B). Sin tierra no llega a la punta.
    await bot.lookAt(new Vec3(a.x + 0.5, y + 2.5, a.z + 0.5), true);
    await sleep(700);
    said = await ask(bot, agent, '@bot córtame ese abeto porfa', 150_000, 6_000);
    let leftA = await left(a);
    const leftB = await left(b);
    record(
      'Entiende "ese abeto" (el que miro) y tala lo que alcanza',
      leftA < logsA && leftB === logsB,
      `quedan ${leftA}/${logsA} en el que miré y ${leftB}/${logsB} en el más cercano; ` +
        `dijo: ${said.join(' | ')}`,
    );

    // 3. Memoria corta: con tierra, "los que te faltaron" (sin decir cuáles ni mirar nada).
    // Solo tiene sentido si el paso 2 dejó el árbol a medias: a veces el bot saca tierra del
    // piso él solo y lo termina. Entonces "los que te faltaron" no se refiere a nada, Claude lo
    // tomaba como "junta más" y talaba los otros árboles (y fallaban los pasos 4 y 8).
    if (leftA === 0) {
      record(
        'Recuerda la conversación ("los que te faltaron") y termina el árbol',
        true,
        'no aplica: en el paso 2 ya taló el árbol completo (consiguió tierra solo)',
      );
    } else {
      await rconCommand(rcon, `give ${agent} dirt 8`);
      await bot.lookAt(new Vec3(ox + 0.5, y + 1, oz + 9.5), true); // mira el suelo, a otro lado
      said = await ask(
        bot,
        agent,
        '@bot ya te di tierra, intenta alcanzar los troncos que te faltaron',
        150_000,
        6_000,
      );
      leftA = await left(a);
      record(
        'Recuerda la conversación ("los que te faltaron") y termina el árbol',
        leftA === 0,
        `quedan ${leftA}/${logsA} en el abeto alto; dijo: ${said.join(' | ')}`,
      );
    }

    // 4. Desde cero: el comando fijo "hazme un pico" falla y Claude toma el pedido.
    await rconCommand(rcon, `clear ${agent}`);
    await rconCommand(rcon, `clear ${TESTER_NAME}`);
    said = await ask(bot, agent, '@bot hazme un pico de madera', 200_000, 6_000);
    // Desde que sabe entregar, a veces se lo pasa al jugador ("hazme" = para mí): también vale.
    const pickaxes =
      (await countItems(rcon, agent, 'wooden_pickaxe')) +
      (await countItems(rcon, TESTER_NAME, 'wooden_pickaxe'));
    record(
      'Pico de madera sin nada en el inventario (tala y fabrica solo)',
      pickaxes >= 1,
      `picos (del bot o del jugador): ${pickaxes}; dijo: ${said.join(' | ')}`,
    );

    // 5. "¿Qué hay cerca mío?": alrededor del jugador, y nombra lo puesto por jugadores.
    const me = bot.entity.position.floored();
    await rconExpect(rcon, `setblock ${me.x + 1} ${y + 1} ${me.z} anvil`, /changed|cambi/i);
    said = await ask(bot, agent, '@bot qué hay cerca mío?', 60_000);
    record(
      'Mira alrededor del jugador y nombra el yunque',
      /yunque|anvil/i.test(said.join(' ')),
      said.join(' | ') || '(sin respuesta)',
    );

    // 6. Algo que todavía no sabe hacer.
    const planksBefore = await countItems(rcon, agent, '#minecraft:planks');
    said = await ask(bot, agent, '@bot constrúyeme una casa estilo Miami acá', 60_000);
    const planksAfter = await countItems(rcon, agent, '#minecraft:planks');
    record(
      'Es honesto con lo que no puede hacer (y no hace cosas al azar)',
      said.length > 0 && !/^listo/i.test(said.at(-1) ?? '') && planksAfter === planksBefore,
      said.join(' | ') || '(sin respuesta)',
    );

    // 7. No rompe sin sentido: sin tijeras las hojas no sueltan nada (antes pelaba el bosque).
    const started = Date.now();
    said = await ask(bot, agent, '@bot rompe hojas de abeto', 90_000, 5_000);
    const seconds = (Date.now() - started) / 1000;
    record(
      'Rompiendo hojas sin tijeras se detiene solo y explica',
      seconds < 60 && /tijera|no solt|nada/i.test(said.join(' ')),
      `${seconds.toFixed(0)} s; dijo: ${said.join(' | ')}`,
    );

    // 8. Cancelar una tarea de Claude a la mitad.
    const logsC = await left(c);
    const stopped = waitForAgentChat(bot, agent, /detenido/i, 60_000);
    const startPos = bot.players[agent]?.entity?.position.clone();
    bot.chat('@bot junta todos los troncos de abeto que puedas');
    // Esperar a que de verdad empiece: que se mueva o que caiga un tronco del árbol C.
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      const moved = startPos && bot.players[agent]?.entity?.position.distanceTo(startPos);
      if ((moved ?? 0) > 0.5 || (await left(c)) < logsC) break;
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

    // 9. "Hasta conseguir X" (Benjamín: "rompe grava hasta que encuentres un pedernal"; antes
    // Claude pedía "10 gravas" y seguía de largo). Parche de 70 gravas en dos capas.
    await rconExpect(
      rcon,
      `fill ${ox + 2} ${y + 1} ${oz + 5} ${ox + 8} ${y + 2} ${oz + 9} gravel`,
      FILLED,
    );
    await rconCommand(rcon, `clear ${agent}`);
    await rconCommand(rcon, `tp ${agent} ${ox + 0.5} ${y + 1} ${oz + 4.5}`);
    await sleep(1500);
    said = await ask(bot, agent, '@bot rompe grava hasta que consigas un pedernal', 240_000, 6_000);
    const flint = await countItems(rcon, agent, 'minecraft:flint');
    const gravel = await countItems(rcon, agent, 'minecraft:gravel');
    record(
      '"Hasta conseguir un pedernal": se detiene al tenerlo',
      // Puede recoger 2 de una vez (uno que había quedado en el suelo): lo que importa es que
      // paró apenas lo tuvo, sin picar todo el parche.
      flint >= 1 && gravel < 64,
      `pedernales: ${flint}; grava recogida: ${gravel} (de 70); dijo: ${said.join(' | ')}`,
    );

    // 10 y 11. Entregar y mostrar (Benjamín: "entrégame el pico" y "póntelo en la mano para
    // verlo"; el bot no tenía cómo).
    await rconCommand(rcon, `clear ${TESTER_NAME}`);
    await rconCommand(rcon, `give ${agent} stone_pickaxe`);
    await rconCommand(rcon, `give ${agent} wooden_sword`);
    said = await ask(bot, agent, '@bot pásame el pico de piedra', 90_000, 5_000);
    const received = await countItems(rcon, TESTER_NAME, 'minecraft:stone_pickaxe');
    record(
      'Entrega un ítem al jugador ("pásame el pico")',
      received === 1,
      `el probador tiene ${received} pico(s) de piedra; dijo: ${said.join(' | ')}`,
    );
    said = await ask(bot, agent, '@bot ponte la espada de madera en la mano', 60_000, 4_000);
    const held = bot.players[agent]?.entity?.heldItem?.name ?? 'nada';
    record(
      'Se pone un ítem en la mano ("ponte la espada")',
      held === 'wooden_sword',
      `en la mano tiene: ${held}; dijo: ${said.join(' | ')}`,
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
