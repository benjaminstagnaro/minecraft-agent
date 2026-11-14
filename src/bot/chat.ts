/** Largo máximo de un mensaje de chat en Minecraft. */
export const MAX_CHAT_LENGTH = 256;
/** Más mensajes seguidos parecerían spam (y el servidor puede expulsar por spam). */
const MAX_PARTS = 3;

/**
 * Divide un texto largo en mensajes de chat de hasta `max` caracteres, cortando entre
 * oraciones o, si no se puede, entre palabras. Claude a veces responde más largo que el
 * límite del chat y antes la respuesta se cortaba a la mitad.
 */
export function splitChat(text: string, max = MAX_CHAT_LENGTH): string[] {
  const parts: string[] = [];
  let rest = text.replace(/\s+/g, ' ').trim();
  while (rest.length > max && parts.length < MAX_PARTS - 1) {
    const window = rest.slice(0, max + 1);
    const sentence = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('? '),
      window.lastIndexOf('! '),
    );
    const word = window.lastIndexOf(' ');
    const cut = sentence > max / 3 ? sentence + 1 : word > 0 ? word : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest.length > max) {
    // Sobra texto: el último mensaje se recorta (entre palabras) y termina en "…".
    const window = rest.slice(0, max - 1);
    const word = window.lastIndexOf(' ');
    rest = `${(word > 0 ? window.slice(0, word) : window).trimEnd()}…`;
  }
  if (rest) parts.push(rest);
  return parts;
}
