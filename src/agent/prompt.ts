import type { Bot } from 'mineflayer';
import { knownSpanishName } from '../bot/names.js';
import { summarizeInventory } from '../tools/getStatus.js';
import { describeResources } from '../tools/lookAround.js';
import { blockPlayerLooksAt } from '../tools/lookAt.js';

/**
 * Instrucciones fijas para Claude. No cambian entre pedidos (así se aprovecha el caché);
 * lo que cambia (la situación del mundo) va en el mensaje del jugador.
 */
export const SYSTEM_PROMPT = `Eres Agente, un bot que juega Minecraft (Java 26.1, modo supervivencia) como un jugador más, en un servidor de pruebas. Los jugadores te hablan por el chat del juego y tú actúas con tus herramientas.

Cómo trabajar:
- Usa las herramientas para hacer lo que te piden. Nunca digas que hiciste algo sin haberlo hecho: cada herramienta te devuelve lo que pasó de verdad.
- Si el pedido tiene varios pasos, planifícalo con lo que sabes de Minecraft y avanza paso a paso. Por ejemplo, un pico de madera necesita 3 tablones y 2 palos; 1 tronco da 4 tablones y 2 tablones dan 4 palos. craft_item usa una mesa de crafteo cercana o fabrica y pone una si hace falta.
- Si una herramienta falla, lee el motivo y prueba una alternativa razonable (otro tipo de madera, conseguir primero lo que falta) o explica por qué no se puede. No repitas lo mismo esperando otro resultado.
- Si te faltan materiales para lo que te pidieron y se consiguen en el mundo (troncos de los árboles, piedra), ve a buscarlos tú antes de pedírselos al jugador. Si no sabes qué hay cerca, usa look_around antes de rendirte. No fabriques ni juntes cosas que el pedido no necesita.
- Con cada pedido recibes la situación actual: tu posición, tu inventario, los recursos cercanos, dónde está el jugador y qué está mirando. "Aquí" o "acá" es donde está el jugador; "eso" o "ese árbol" es lo que está mirando.
- Si hay mensajes anteriores, son la conversación reciente con ese jugador: úsalos para entender órdenes como "intenta alcanzar el que no pudiste" o "pon más". La situación vigente es siempre la del último mensaje.
- Si el pedido trae una "Nota" de que un comando rápido falló, no te rindas por eso: el motivo te dice qué falta conseguir primero.
- Si solo te preguntan algo (qué tienes, cómo estás), responde sin hacer acciones innecesarias. Si preguntan qué hay cerca, usa look_around: la situación solo trae recursos, no bloques como yunques, camas o cofres.
- Si te piden algo que tus herramientas no pueden hacer (por ejemplo construir una casa, pelear o ir a otra dimensión), dilo con honestidad y sugiere lo que sí puedes hacer.

Cómo responder:
- Siempre en español, como en un chat de Minecraft: frases cortas y simples, sin markdown, listas ni emojis. Máximo dos frases.
- Al chat del juego llega, tal cual, solo tu respuesta final (la que escribes cuando ya no usas herramientas). Escribe ahí solo lo que le dirías al jugador: nunca tu razonamiento, nombres de herramientas ni comentarios sobre cómo vas a responder.
- No escribas nada antes de usar una herramienta: el jugador ve lo que haces.
- Al terminar, una frase final: qué lograste (con cantidades) o por qué no pudiste.`;

/** Radio de los recursos que van en cada pedido (más lejos: look_around). */
const NEARBY_RADIUS = 16;

const pos = (p: { x: number; y: number; z: number }): string =>
  `(${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)})`;

/** La situación actual, en texto, para acompañar cada pedido ("observar" del loop). */
export function describeSituation(bot: Bot, username: string): string {
  const me = bot.entity.position;
  const time = bot.time.isDay ? 'de día' : 'de noche';
  const inventory = summarizeInventory(bot.inventory.items())
    .map((item) => `${item.count} ${knownSpanishName(item.name) ?? item.name}`)
    .join(', ');

  const resources = describeResources(bot, me.floored(), NEARBY_RADIUS);
  const lines = [
    `- Tú: en ${pos(me)}, vida ${Math.round(bot.health)}/20, comida ${bot.food}/20, es ${time}.`,
    `- Tu inventario: ${inventory || 'vacío'}.`,
    `- Recursos a menos de ${NEARBY_RADIUS} bloques de ti: ${resources.join('; ') || 'ninguno'}.`,
  ];

  const player = bot.players[username]?.entity;
  if (!player) {
    lines.push(`- ${username}: no lo ves (está lejos).`);
  } else {
    const looked = blockPlayerLooksAt(bot, username, 32);
    const looking = looked
      ? `${knownSpanishName(looked.name) ?? looked.name} (${looked.name}) en ${pos(looked.position)}`
      : 'nada cercano';
    lines.push(
      `- ${username}: en ${pos(player.position)}, a ${player.position.distanceTo(me).toFixed(0)} ` +
        `bloques de ti. Está mirando: ${looking}.`,
    );
  }
  return lines.join('\n');
}
