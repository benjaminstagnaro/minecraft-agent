/**
 * Utilidades compartidas por las pruebas end-to-end (scripts/smoke-*.ts).
 * Cada prueba conecta un bot "Probador" que actúa como jugador y usa RCON para preparar
 * el escenario y verificar resultados en el servidor real.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import mineflayer, { type Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
import { createMovements } from '../../src/bot/pathing.js';
import { verifyTestServer } from '../../src/bot/safety.js';
import type { AppConfig } from '../../src/config.js';
import { rconCommand, type RconOptions } from './rcon.js';

const { pathfinder } = pathfinderPkg;

export const TESTER_NAME = 'Probador';

// ─────────────────────────────── resultados ───────────────────────────────

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: CheckResult[] = [];

export function record(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✔' : '✖'} ${name}: ${detail}`);
}

let finished = false;

/** Imprime el resumen y termina el proceso con código 0 (todo OK) o 1. */
export function finish(): void {
  if (finished) return;
  finished = true;
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    `\n${failed === 0 ? 'PRUEBA OK' : 'PRUEBA FALLIDA'}: ${results.length - failed}/${results.length} chequeos`,
  );
  setTimeout(() => process.exit(failed === 0 ? 0 : 1), 300);
}

// ─────────────────────────────── esperas ───────────────────────────────

export async function waitFor(
  predicate: () => boolean,
  timeoutMs: number,
  everyMs = 250,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(everyMs);
  }
  return predicate();
}

/** Espera un mensaje de chat del agente que calce con `pattern`. */
export function waitForAgentChat(
  bot: Bot,
  agentName: string,
  pattern: RegExp,
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    const onChat = (username: string, message: string): void => {
      if (username === agentName && pattern.test(message)) {
        cleanup();
        resolve(message);
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeoutMs);
    const cleanup = (): void => {
      clearTimeout(timer);
      bot.off('chat', onChat);
    };
    bot.on('chat', onChat);
  });
}

// ─────────────────────────────── RCON ───────────────────────────────

/** Ejecuta un comando por RCON y exige que la respuesta calce con `ok`. */
export async function rconExpect(rcon: RconOptions, command: string, ok: RegExp): Promise<string> {
  const response = await rconCommand(rcon, command);
  if (!ok.test(response)) throw new Error(`RCON "${command}" respondió: ${response}`);
  return response;
}

// ─────────────────────────────── mundo ───────────────────────────────

const FILLED = /filled|rellen/i;

/** Cuántos ítems del tipo/etiqueta tiene un jugador (sin quitárselos: `clear ... 0`). */
export async function countItems(rcon: RconOptions, player: string, item: string): Promise<number> {
  const response = await rconCommand(rcon, `clear ${player} ${item} 0`);
  const match = /(\d+)/.exec(response);
  return match ? Number(match[1]) : 0;
}

/** Troncos de un tipo en la columna (x, z), entre las alturas `fromY` y `toY`. */
export async function logsInColumn(
  rcon: RconOptions,
  x: number,
  z: number,
  fromY: number,
  toY: number,
  log = 'oak_log',
): Promise<number> {
  let count = 0;
  for (let y = fromY; y <= toY; y++) {
    const response = await rconCommand(rcon, `execute if block ${x} ${y} ${z} minecraft:${log}`);
    if (/passed|superad|correct/i.test(response)) count++;
  }
  return count;
}

/**
 * Abeto fijo sobre el suelo `groundY`, con copa de hojas naturales (persistent=false): para el
 * bot es un árbol de verdad. Con 9 troncos, los 3 de arriba no se alcanzan desde el suelo.
 */
export async function buildSpruceAt(
  rcon: RconOptions,
  x: number,
  groundY: number,
  z: number,
  height = 9,
): Promise<number> {
  const y = groundY;
  const h = height;
  const leaves = 'spruce_leaves[persistent=false,distance=1]';
  // Capas de la copa (altura sobre el piso, radio), alternadas como un abeto real.
  const layers = (
    [
      [h - 5, 2],
      [h - 4, 1],
      [h - 3, 2],
      [h - 2, 1],
      [h - 1, 1],
      [h, 1],
    ] as [number, number][]
  ).filter(([dy]) => dy >= 2);
  await rconExpect(rcon, `fill ${x} ${y + 1} ${z} ${x} ${y + h} ${z} spruce_log`, FILLED);
  for (const [dy, r] of layers) {
    await rconExpect(
      rcon,
      `fill ${x - r} ${y + dy} ${z - r} ${x + r} ${y + dy} ${z + r} ${leaves} replace air`,
      FILLED,
    );
  }
  // "Could not set the block" = ya había una hoja igual ahí (de un árbol anterior en el mismo
  // lugar que aún no se deshace): para la prueba da lo mismo.
  await rconExpect(
    rcon,
    `setblock ${x} ${y + h + 1} ${z} ${leaves}`,
    /changed|cambi|could not set/i,
  );
  return h;
}

// ─────────────────────────────── probador ───────────────────────────────

/** Conecta el bot probador (verificando antes que sea el servidor de pruebas). */
export async function connectTester(config: AppConfig): Promise<Bot> {
  const { host, port, version } = config.server;
  // El probador también respeta la regla 1: solo entra al servidor de pruebas.
  const check = await verifyTestServer({
    host,
    port,
    marker: config.safety.serverMarker,
    expectedVersion: version,
  });
  if (!check.ok) throw new Error(check.reason);

  const bot = mineflayer.createBot({ host, port, version, username: TESTER_NAME, auth: 'offline' });
  bot.loadPlugin(pathfinder);
  await new Promise<void>((resolve, reject) => {
    bot.once('spawn', () => resolve());
    bot.once('kicked', (reason) => reject(new Error(`Probador expulsado: ${reason}`)));
    bot.once('error', reject);
  });
  // El probador se mueve con la misma configuración que el agente (no rompe nada, esquiva bayas).
  bot.pathfinder.setMovements(createMovements(bot));
  // Si el probador se desconecta a mitad de la prueba, Node se queda sin nada pendiente y termina
  // SIN imprimir el resumen (pasó: la prueba "se cortaba" sin error). Que quede a la vista.
  bot.on('kicked', (reason) =>
    console.log(`✖ El probador fue expulsado: ${JSON.stringify(reason)}`),
  );
  bot.on('error', (error) => console.log(`✖ Error de conexión del probador: ${String(error)}`));
  bot.on('end', (reason) => {
    if (!finished) {
      record('Prueba', false, `el probador se desconectó a mitad de la prueba (${reason})`);
      finish();
    }
  });

  if (!bot.players[config.bot.name]) {
    bot.quit();
    throw new Error(`${config.bot.name} no está conectado. Inicia el agente con: npm run dev`);
  }
  return bot;
}

// ─────────────────────────────── vida del agente ───────────────────────────────

/** Vigila la vida del agente (por RCON) y guarda la mínima. */
export class HealthWatch {
  min = Infinity;
  start: number | undefined;
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  constructor(
    private readonly rcon: RconOptions,
    private readonly agentName: string,
  ) {}

  async read(): Promise<number | undefined> {
    const response = await rconCommand(this.rcon, `data get entity ${this.agentName} Health`);
    const match = /([\d.]+)f?\s*$/.exec(response.trim());
    return match ? Number(match[1]) : undefined;
  }

  async begin(): Promise<void> {
    this.start = await this.read();
    this.timer = setInterval(() => {
      if (this.busy) return;
      this.busy = true;
      this.read()
        .then((health) => {
          if (health !== undefined) this.min = Math.min(this.min, health);
        })
        .catch(() => undefined)
        .finally(() => (this.busy = false));
    }, 400);
  }

  end(): void {
    clearInterval(this.timer);
  }
}
