import Anthropic from '@anthropic-ai/sdk';
import type { Bot } from 'mineflayer';
import type { MovementController } from '../bot/movement.js';
import { createLogger } from '../logger.js';
import { wait } from '../tools/abort.js';
import { TOOLS } from '../tools/registry.js';
import type { ActionRunner } from '../tools/runner.js';
import type { Tool } from '../tools/types.js';
import { runAgentLoop, type ToolOutcome } from './loop.js';
import { ConversationMemory } from './memory.js';
import { describeUsage } from './pricing.js';
import { describeSituation, SYSTEM_PROMPT } from './prompt.js';
import { MOVEMENT_TOOLS, toClaudeTool } from './tools.js';

const log = createLogger('ia');

/** Acciones que mueven al bot: antes de hacerlas deja de seguir al jugador. */
const ACTIONS = new Set(['collect_block', 'craft_item', 'place_block', 'go_to']);
const COME_TIMEOUT_MS = 60_000;
/** Si llega a esta distancia del jugador, "ven" cuenta como logrado. */
const ARRIVED_DISTANCE = 4;
const CANCELLED_BY_PLAYER = 'cancelado por el jugador';

export interface AgentDeps {
  bot: Bot;
  runner: ActionRunner;
  movement: MovementController;
  say: (message: string) => void;
  model: string;
  maxSteps: number;
  /** Para tests; por defecto, un cliente que lee ANTHROPIC_API_KEY del entorno. */
  client?: Anthropic;
}

/**
 * El "cerebro": recibe una orden en lenguaje natural, se la pasa a Claude con la situación
 * del mundo y ejecuta las herramientas que pida (con el mismo ejecutor de acciones que los
 * comandos fijos). Una tarea a la vez: una orden nueva reemplaza a la anterior.
 */
export class Agent {
  private readonly client: Anthropic;
  private readonly tools: Anthropic.Tool[];
  private readonly byName: Map<string, Tool>;
  private readonly memory = new ConversationMemory();
  private current: { controller: AbortController; done: Promise<void> } | undefined;

  constructor(private readonly deps: AgentDeps) {
    this.client = deps.client ?? new Anthropic();
    const tools = TOOLS as readonly Tool[];
    this.byName = new Map(tools.map((tool) => [tool.name, tool]));
    this.tools = [...tools.map(toClaudeTool), ...MOVEMENT_TOOLS];
  }

  /**
   * Atiende una orden. Termina cuando la tarea termina (o la cancelan). `note` es contexto
   * extra para Claude, por ejemplo: "lo intenté con un comando rápido y falló por X".
   */
  async handle(username: string, text: string, note?: string): Promise<void> {
    await this.cancel('reemplazada por una orden nueva');
    const controller = new AbortController();
    const done = this.run(username, text, note, controller.signal);
    this.current = { controller, done };
    try {
      await done;
    } finally {
      if (this.current?.done === done) this.current = undefined;
    }
  }

  /** Cancela la tarea en curso (si hay) y espera a que suelte todo. */
  async cancel(reason = CANCELLED_BY_PLAYER): Promise<boolean> {
    const current = this.current;
    if (!current) return false;
    current.controller.abort(reason);
    await this.deps.runner.cancel(reason);
    await current.done;
    return true;
  }

  private async run(
    username: string,
    text: string,
    note: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    const { bot, say, model, maxSteps } = this.deps;
    const history = this.memory.history(username);
    log.info(
      `▶ ${username} pidió: "${text}" (${model}, máx. ${maxSteps} pasos` +
        `${history.length > 0 ? `, recuerda ${history.length} mensajes` : ''})`,
    );
    const request =
      `${username} dice: "${text}"\n\n` +
      (note ? `Nota: ${note}\n\n` : '') +
      `Situación actual:\n${describeSituation(bot, username)}`;

    const started = Date.now();
    const result = await runAgentLoop(request, {
      model,
      system: SYSTEM_PROMPT,
      tools: this.tools,
      maxSteps,
      callModel: (params, abortSignal) =>
        this.client.messages.create(params, { signal: abortSignal }),
      runTool: (name, input, abortSignal) => this.runTool(name, input, username, abortSignal),
      onProgress: say,
      history,
      signal,
      log,
    });
    this.memory.remember(username, request, result);

    // Regla 3: tokens y costo de cada tarea en el log.
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    log.info(
      `■ ${result.outcome} en ${seconds} s: ${result.steps} llamadas a Claude, ` +
        `${result.toolCalls} acciones; ${describeUsage(model, result.usage)}`,
    );
    // Si la reemplazó otra orden, no decir nada: la orden nueva habla por sí sola.
    if (result.outcome === 'cancelled' && signal.reason !== CANCELLED_BY_PLAYER) return;
    say(result.reply);
  }

  private async runTool(
    name: string,
    input: unknown,
    username: string,
    signal: AbortSignal,
  ): Promise<ToolOutcome> {
    const { runner, movement } = this.deps;
    if (name === 'follow_player') {
      movement.follow(username);
      return movement.currentMode === 'following'
        ? { ok: true, message: `Ahora sigo a ${username} (hasta que diga "@bot para").` }
        : { ok: false, message: `No veo a ${username}: está muy lejos.` };
    }
    if (name === 'come_to_player') return this.comeTo(username, signal);

    const tool = this.byName.get(name);
    if (!tool) return { ok: false, message: `No existe la herramienta "${name}".` };
    if (ACTIONS.has(name)) movement.stop(true);
    // El ejecutor valida los parámetros con zod, aplica el tiempo máximo y permite cancelar.
    return runner.run(tool, input);
  }

  /** "Ven": camina hasta el jugador y espera a llegar (o a rendirse). */
  private async comeTo(username: string, signal: AbortSignal): Promise<ToolOutcome> {
    const { bot, movement } = this.deps;
    movement.comeTo(username);
    if (movement.currentMode !== 'coming') {
      return { ok: false, message: `No veo a ${username}: está muy lejos.` };
    }
    const deadline = Date.now() + COME_TIMEOUT_MS;
    try {
      while (movement.currentMode === 'coming' && Date.now() < deadline) await wait(250, signal);
    } finally {
      if (movement.currentMode === 'coming') movement.stop(true);
    }
    const player = bot.players[username]?.entity;
    const distance = player ? player.position.distanceTo(bot.entity.position) : Infinity;
    return distance <= ARRIVED_DISTANCE
      ? { ok: true, message: `Llegué donde ${username}.` }
      : {
          ok: false,
          message: `No logré llegar donde ${username} (quedé a ${distance.toFixed(0)} bloques).`,
        };
  }
}
