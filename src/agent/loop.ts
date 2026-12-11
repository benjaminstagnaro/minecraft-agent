import type Anthropic from '@anthropic-ai/sdk';
import type { Logger } from '../logger.js';
import { isAbortError, throwIfAborted } from '../tools/abort.js';
import { describeApiError } from './errors.js';
import { addUsage, emptyUsage, type TokenUsage } from './pricing.js';

/**
 * El loop del agente (etapa 3):
 *   1. Observar: la orden del jugador llega junto con la situación actual del bot.
 *   2. Pensar: se la mandamos a Claude con la lista de herramientas.
 *   3. Actuar: ejecutamos la herramienta que pidió.
 *   4. Revisar: le devolvemos el resultado real (éxito o error con el motivo).
 *   5. Repetir hasta que Claude responda sin pedir herramientas, se cancele ("@bot para")
 *      o se llegue al máximo de pasos (regla 3: límite de costo).
 *
 * No conoce Mineflayer ni el SDK directamente: recibe cómo llamar al modelo y cómo
 * ejecutar una herramienta. Así se testea con un Claude de mentira, sin gastar nada.
 */

export type CallModel = (
  params: Anthropic.MessageCreateParamsNonStreaming,
  signal: AbortSignal,
) => Promise<Anthropic.Message>;

export interface ToolOutcome {
  ok: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export type RunTool = (name: string, input: unknown, signal: AbortSignal) => Promise<ToolOutcome>;

export interface AgentLoopOptions {
  model: string;
  system: string;
  tools: Anthropic.Tool[];
  /** Máximo de llamadas al modelo en esta tarea. */
  maxSteps: number;
  maxTokens?: number;
  callModel: CallModel;
  runTool: RunTool;
  /** Conversación reciente con este jugador (memoria corta), antes del pedido nuevo. */
  history?: Anthropic.MessageParam[];
  signal: AbortSignal;
  log: Logger;
}

export type LoopOutcome = 'done' | 'step_limit' | 'cancelled' | 'refused' | 'error';

export interface AgentLoopResult {
  outcome: LoopOutcome;
  /** Frase final para el chat. */
  reply: string;
  /** Llamadas al modelo. */
  steps: number;
  /** Herramientas ejecutadas. */
  toolCalls: number;
  usage: TokenUsage;
  /** Los mensajes de ESTA tarea (pedido, turnos y respuesta final), para la memoria corta. */
  transcript: Anthropic.MessageParam[];
}

const DEFAULT_MAX_TOKENS = 8000;

const textOf = (message: Anthropic.Message): string =>
  message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join(' ')
    .trim();

/** El resultado de la herramienta, tal como lo verá Claude. */
export function formatToolResult(outcome: ToolOutcome): string {
  return outcome.data === undefined
    ? outcome.message
    : `${outcome.message}\n${JSON.stringify(outcome.data)}`;
}

export async function runAgentLoop(
  request: string,
  options: AgentLoopOptions,
): Promise<AgentLoopResult> {
  const { signal, log } = options;
  const history = options.history ?? [];
  const messages: Anthropic.MessageParam[] = [...history, { role: 'user', content: request }];
  let usage = emptyUsage();
  let steps = 0;
  let toolCalls = 0;
  const finish = (outcome: LoopOutcome, reply: string): AgentLoopResult => ({
    outcome,
    reply,
    steps,
    toolCalls,
    usage,
    transcript: messages.slice(history.length),
  });

  try {
    while (steps < options.maxSteps) {
      throwIfAborted(signal);
      steps++;
      const response = await options.callModel(
        {
          model: options.model,
          max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
          system: options.system,
          tools: options.tools,
          // Una acción a la vez: el bot no puede talar y craftear al mismo tiempo.
          tool_choice: { type: 'auto', disable_parallel_tool_use: true },
          // Caché automático: el system y las herramientas no cambian entre pasos.
          cache_control: { type: 'ephemeral' },
          messages,
        },
        signal,
      );
      usage = addUsage(usage, response.usage);
      const text = textOf(response);

      if (response.stop_reason === 'refusal') {
        return finish('refused', 'No puedo ayudar con eso.');
      }
      const toolUses = response.content.filter(
        (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
      );
      if (toolUses.length === 0) {
        messages.push({ role: 'assistant', content: response.content });
        return finish('done', text || 'Listo.');
      }
      if (response.stop_reason === 'max_tokens') {
        // Una herramienta cortada a la mitad no se ejecuta: sus parámetros pueden estar truncados.
        return finish('error', 'Me enredé pensando la respuesta. Pídemelo de forma más simple.');
      }

      // Se devuelve el contenido completo (incluye los bloques de razonamiento) sin tocarlo.
      messages.push({ role: 'assistant', content: response.content });
      // Lo que escribe junto a una herramienta NO va al chat, solo al log: a veces es su
      // razonamiento ("Probador me pregunta qué tengo, así que...") y salía tal cual en el juego.
      // Al chat llega solo la respuesta final.
      if (text) log.info(`Claude (no va al chat): ${text}`);

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const use of toolUses) {
        toolCalls++;
        log.info(`Claude pide ${use.name}`, use.input);
        const outcome = await options.runTool(use.name, use.input, signal);
        results.push({
          type: 'tool_result',
          tool_use_id: use.id,
          content: formatToolResult(outcome),
          is_error: !outcome.ok,
        });
      }
      messages.push({ role: 'user', content: results });
    }
    return finish(
      'step_limit',
      `Me detuve: llegué al límite de ${options.maxSteps} pasos para esta tarea. Pídemelo por partes.`,
    );
  } catch (error) {
    if (isAbortError(error) || signal.aborted) return finish('cancelled', 'Detenido.');
    log.error('Error en la llamada a Claude', error);
    return finish('error', describeApiError(error));
  }
}
