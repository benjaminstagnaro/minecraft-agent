import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import type { AgentLoopResult } from '../src/agent/loop.js';
import { ConversationMemory } from '../src/agent/memory.js';
import { emptyUsage } from '../src/agent/pricing.js';

const result = (
  outcome: AgentLoopResult['outcome'],
  reply: string,
  transcript: Anthropic.MessageParam[] = [],
): AgentLoopResult => ({ outcome, reply, steps: 1, toolCalls: 0, usage: emptyUsage(), transcript });

const done = (request: string, reply: string): AgentLoopResult =>
  result('done', reply, [
    { role: 'user', content: request },
    { role: 'assistant', content: reply },
  ]);

describe('ConversationMemory (memoria corta por jugador)', () => {
  it('recuerda lo último que hablaron', () => {
    const memory = new ConversationMemory();
    memory.remember('Benja', 'córtame ese árbol', done('córtame ese árbol', 'Talé 7 de 8.'));
    expect(memory.history('Benja')).toEqual([
      { role: 'user', content: 'córtame ese árbol' },
      { role: 'assistant', content: 'Talé 7 de 8.' },
    ]);
  });

  it('cada jugador tiene su propia conversación', () => {
    const memory = new ConversationMemory();
    memory.remember('Benja', 'a', done('a', 'A'));
    expect(memory.history('Otro')).toEqual([]);
  });

  it('una tarea cortada se guarda solo con el pedido y la respuesta (nada a medias)', () => {
    const memory = new ConversationMemory();
    const halfway: Anthropic.MessageParam[] = [
      { role: 'user', content: 'junta troncos' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }] },
    ];
    memory.remember('Benja', 'junta troncos', result('cancelled', 'Detenido.', halfway));
    expect(memory.history('Benja')).toEqual([
      { role: 'user', content: 'junta troncos' },
      { role: 'assistant', content: 'Detenido.' },
    ]);
  });

  it('solo las últimas 3 tareas', () => {
    const memory = new ConversationMemory();
    for (const n of [1, 2, 3, 4]) memory.remember('Benja', `p${n}`, done(`p${n}`, `r${n}`));
    const said = memory.history('Benja').map((m) => m.content);
    expect(said).toEqual(['p2', 'r2', 'p3', 'r3', 'p4', 'r4']);
  });

  it('olvida tras 10 minutos sin hablar', () => {
    let clock = 0;
    const memory = new ConversationMemory(10 * 60_000, 3, () => clock);
    memory.remember('Benja', 'a', done('a', 'A'));
    clock = 9 * 60_000;
    expect(memory.history('Benja')).toHaveLength(2);
    clock = 21 * 60_000;
    expect(memory.history('Benja')).toEqual([]);
  });
});
