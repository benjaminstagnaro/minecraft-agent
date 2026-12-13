import type Anthropic from '@anthropic-ai/sdk';
import type { AgentLoopResult } from './loop.js';

/**
 * Memoria corta de la conversación con cada jugador, para entender órdenes que siguen a
 * otra: "intenta alcanzar el que no pudiste", "coloca más", "otra vez". Sin esto, cada
 * pedido empezaba de cero (lo vio Benjamín: fue a talar otro árbol).
 *
 * La memoria larga (lugares, habilidades) es la etapa 6.
 */
export class ConversationMemory {
  private readonly byPlayer = new Map<string, { at: number; tasks: Anthropic.MessageParam[][] }>();

  constructor(
    /** Se olvida la conversación tras este tiempo sin hablar. */
    private readonly ttlMs = 10 * 60_000,
    /** Tareas recientes que se recuerdan (las más viejas se olvidan). */
    private readonly maxTasks = 3,
    private readonly now: () => number = Date.now,
  ) {}

  /** La conversación reciente con el jugador, lista para mandarla antes del pedido nuevo. */
  history(player: string): Anthropic.MessageParam[] {
    const entry = this.byPlayer.get(player);
    if (!entry) return [];
    if (this.now() - entry.at > this.ttlMs) {
      this.byPlayer.delete(player);
      return [];
    }
    return entry.tasks.flat();
  }

  /**
   * Guarda una tarea terminada. Si terminó bien, completa (con los resultados de las
   * herramientas: ahí están los detalles, como dónde quedó un tronco). Si se cortó a la
   * mitad, solo el pedido y la respuesta: así nunca queda una herramienta sin su resultado.
   */
  remember(player: string, request: string, result: AgentLoopResult): void {
    const task: Anthropic.MessageParam[] =
      result.outcome === 'done'
        ? result.transcript
        : [
            { role: 'user', content: request },
            { role: 'assistant', content: result.reply },
          ];
    this.history(player); // olvida lo anterior si ya expiró
    const previous = this.byPlayer.get(player)?.tasks ?? [];
    this.byPlayer.set(player, {
      at: this.now(),
      tasks: [...previous, task].slice(-this.maxTasks),
    });
  }

  forget(player: string): void {
    this.byPlayer.delete(player);
  }
}
