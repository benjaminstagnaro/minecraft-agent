import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  runAgentLoop,
  type AgentLoopOptions,
  type CallModel,
  type RunTool,
} from '../src/agent/loop.js';

// ───────────── un Claude de mentira: respuestas guionadas, sin llamar a la API ─────────────

type Block = Anthropic.ContentBlock;

function reply(
  content: Block[],
  stop_reason: Anthropic.StopReason = 'end_turn',
): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content,
    stop_reason,
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 20,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
  } as unknown as Anthropic.Message;
}
const text = (t: string) => ({ type: 'text', text: t, citations: null }) as unknown as Block;
const toolUse = (name: string, input: unknown, id = `tu_${name}`) =>
  ({ type: 'tool_use', id, name, input }) as unknown as Block;
const thinking = () => ({ type: 'thinking', thinking: '', signature: 'firma' }) as unknown as Block;

/** Devuelve las respuestas en orden y guarda lo que recibió cada llamada. */
function scripted(...responses: Anthropic.Message[]) {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const callModel: CallModel = (params) => {
    // Copia: el loop sigue agregando mensajes al mismo arreglo después.
    calls.push({ ...params, messages: [...params.messages] });
    const next = responses.shift();
    if (!next) throw new Error('el test no preparó más respuestas');
    return Promise.resolve(next);
  };
  return { callModel, calls };
}

const silent = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function options(
  callModel: CallModel,
  runTool: RunTool,
  extra: Partial<AgentLoopOptions> = {},
): AgentLoopOptions {
  return {
    model: 'claude-haiku-5-5',
    system: 'sistema de prueba',
    tools: [],
    maxSteps: 5,
    callModel,
    runTool,
    signal: new AbortController().signal,
    log: silent,
    ...extra,
  };
}

const noTools: RunTool = () => Promise.reject(new Error('no debería ejecutar herramientas'));

// ───────────────────────────────────── tests ─────────────────────────────────────

describe('runAgentLoop', () => {
  it('una pregunta simple: responde sin usar herramientas', async () => {
    const { callModel, calls } = scripted(reply([text('Tengo 3 troncos de abeto.')]));
    const result = await runAgentLoop('¿qué tienes?', options(callModel, noTools));
    expect(result).toMatchObject({ outcome: 'done', reply: 'Tengo 3 troncos de abeto.', steps: 1 });
    expect(result.usage).toMatchObject({ input: 100, output: 20 });
    // Una acción a la vez, y con caché para el system y las herramientas.
    expect(calls[0]).toMatchObject({
      tool_choice: { type: 'auto', disable_parallel_tool_use: true },
      cache_control: { type: 'ephemeral' },
    });
  });

  it('usa una herramienta, le devuelve el resultado real y termina', async () => {
    const { callModel, calls } = scripted(
      reply([thinking(), text('Voy a talar.'), toolUse('collect_block', { count: 3 })], 'tool_use'),
      reply([text('Listo: junté 3 troncos.')]),
    );
    const runTool = vi.fn<RunTool>().mockResolvedValue({ ok: true, message: 'Listo: junté 3.' });
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const result = await runAgentLoop('junta 3 troncos', options(callModel, runTool, { log }));

    expect(runTool).toHaveBeenCalledWith('collect_block', { count: 3 }, expect.anything());
    // Lo escrito junto a la herramienta queda en el log, no en la respuesta para el chat.
    expect(log.info).toHaveBeenCalledWith('Claude (no va al chat): Voy a talar.');
    expect(result).toMatchObject({ outcome: 'done', steps: 2, toolCalls: 1 });
    expect(result.reply).toBe('Listo: junté 3 troncos.');
    expect(result.usage.input).toBe(200);

    // 2ª llamada: el turno de Claude se devuelve COMPLETO (con el razonamiento) y el resultado
    // va como tool_result con el mismo id.
    const second = calls[1]!.messages;
    expect(second[1]).toEqual({
      role: 'assistant',
      content: [thinking(), text('Voy a talar.'), toolUse('collect_block', { count: 3 })],
    });
    expect(second[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tu_collect_block',
          content: 'Listo: junté 3.',
          is_error: false,
        },
      ],
    });
  });

  it('si la herramienta falla, Claude recibe el motivo marcado como error', async () => {
    const { callModel, calls } = scripted(
      reply([toolUse('craft_item', { count: 1 })], 'tool_use'),
      reply([text('No pude: me faltan tablones.')]),
    );
    const runTool: RunTool = () =>
      Promise.resolve({ ok: false, message: 'me faltan 1 tablones', data: { have: 2 } });
    const result = await runAgentLoop('craftea un pico', options(callModel, runTool));
    expect(result.reply).toBe('No pude: me faltan tablones.');
    expect(calls[1]!.messages[2]).toMatchObject({
      content: [{ is_error: true, content: 'me faltan 1 tablones\n{"have":2}' }],
    });
  });

  it('se detiene al llegar al máximo de pasos (límite de costo)', async () => {
    const always = () => reply([toolUse('look_around', {})], 'tool_use');
    const { callModel, calls } = scripted(always(), always(), always(), always(), always());
    const runTool: RunTool = () => Promise.resolve({ ok: true, message: 'nada' });
    const result = await runAgentLoop('...', options(callModel, runTool, { maxSteps: 3 }));
    expect(result.outcome).toBe('step_limit');
    expect(result.steps).toBe(3);
    expect(calls).toHaveLength(3);
    expect(result.reply).toMatch(/límite de 3 pasos/);
  });

  it('"para" durante una acción: no vuelve a llamar a Claude', async () => {
    const controller = new AbortController();
    const { callModel, calls } = scripted(
      reply([toolUse('collect_block', {})], 'tool_use'),
      reply([text('no debería llegar aquí')]),
    );
    const runTool: RunTool = () => {
      controller.abort('cancelado por el jugador');
      return Promise.resolve({ ok: false, message: 'Detenido: cancelado por el jugador.' });
    };
    const result = await runAgentLoop(
      '...',
      options(callModel, runTool, { signal: controller.signal }),
    );
    expect(result.outcome).toBe('cancelled');
    expect(calls).toHaveLength(1);
  });

  it('memoria corta: manda la conversación anterior y devuelve la transcripción de esta tarea', async () => {
    const history: Anthropic.MessageParam[] = [
      { role: 'user', content: 'córtame ese árbol' },
      { role: 'assistant', content: [text('Talé 7; no alcancé el de (-25, 71, 168).')] },
    ];
    const { callModel, calls } = scripted(reply([text('Voy por ese tronco.')]));
    const result = await runAgentLoop('intenta alcanzar el que no pudiste', {
      ...options(callModel, noTools),
      history,
    });
    // Claude ve primero la conversación anterior y después el pedido nuevo.
    expect(calls[0]!.messages).toEqual([
      ...history,
      { role: 'user', content: 'intenta alcanzar el que no pudiste' },
    ]);
    // La transcripción es solo de esta tarea y termina con la respuesta de Claude.
    expect(result.transcript).toEqual([
      { role: 'user', content: 'intenta alcanzar el que no pudiste' },
      { role: 'assistant', content: [text('Voy por ese tronco.')] },
    ]);
  });

  it('respeta un rechazo de seguridad sin ejecutar nada', async () => {
    const { callModel } = scripted(reply([toolUse('collect_block', {})], 'refusal'));
    const result = await runAgentLoop('...', options(callModel, noTools));
    expect(result.outcome).toBe('refused');
  });

  it('no ejecuta una herramienta cortada por max_tokens (parámetros truncados)', async () => {
    const { callModel } = scripted(reply([toolUse('place_block', { x: 1 })], 'max_tokens'));
    const result = await runAgentLoop('...', options(callModel, noTools));
    expect(result.outcome).toBe('error');
  });

  it('si la API falla, explica en español sin romper el bot', async () => {
    const callModel: CallModel = () => Promise.reject(new Error('sin red'));
    const result = await runAgentLoop('...', options(callModel, noTools));
    expect(result.outcome).toBe('error');
    expect(result.reply).toMatch(/log/);
  });
});
