import { describe, expect, it } from 'vitest';
import { splitChat } from '../src/bot/chat.js';

describe('splitChat (respuestas largas en varios mensajes)', () => {
  it('un texto corto queda igual', () => {
    expect(splitChat('Listo: junté 6 troncos.')).toEqual(['Listo: junté 6 troncos.']);
  });

  it('corta entre oraciones cuando puede', () => {
    const text = 'Primera oración bastante larga. Segunda oración también larga.';
    expect(splitChat(text, 40)).toEqual([
      'Primera oración bastante larga.',
      'Segunda oración también larga.',
    ]);
  });

  it('si no hay oraciones, corta entre palabras (nunca a la mitad de una)', () => {
    const parts = splitChat('palabra '.repeat(20).trim(), 30);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(30);
      expect(part.split(' ').every((w) => w === 'palabra' || w === 'palabra…')).toBe(true);
    }
  });

  it('a lo más 3 mensajes (más sería spam): el último se recorta con "…"', () => {
    const parts = splitChat('Una oración. '.repeat(100), 40);
    expect(parts).toHaveLength(3);
    expect(parts[2]!.length).toBeLessThanOrEqual(40);
    expect(parts[2]!.endsWith('…')).toBe(true);
  });

  it('la respuesta de la casa estilo Miami (305 caracteres) cabe completa en 2 mensajes', () => {
    const reply =
      'No puedo construir una casa estilo Miami: mis herramientas solo colocan bloques sueltos, ' +
      'y tengo pocos materiales (3 troncos, 3 tablones y un pico de madera). Puedo talar más ' +
      'madera, fabricar herramientas y poner bloques en posiciones concretas si me dices dónde. ' +
      '¿Quieres que empiece juntando madera?';
    const parts = splitChat(reply);
    expect(parts).toHaveLength(2);
    expect(parts.join(' ')).toBe(reply);
  });
});
