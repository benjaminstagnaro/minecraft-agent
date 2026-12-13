import Anthropic from '@anthropic-ai/sdk';

/**
 * Frase para el chat cuando falla la llamada a Claude. Usa las clases de error del SDK
 * (de la más específica a la más general), nunca compara textos del mensaje.
 */
export function describeApiError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'Mi API key de Claude no funciona: revisa ANTHROPIC_API_KEY en .env.';
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return 'Mi API key no tiene permiso para usar ese modelo.';
  }
  if (error instanceof Anthropic.NotFoundError) {
    return 'El modelo configurado no existe: revisa MODELO_RAPIDO en .env.';
  }
  if (error instanceof Anthropic.RateLimitError) {
    return 'Claude está saturado ahora mismo. Inténtalo en un minuto.';
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return 'No me pude conectar con Claude (¿hay internet?).';
  }
  if (error instanceof Anthropic.BadRequestError) {
    return 'Claude rechazó la solicitud (puede ser falta de créditos). Detalle en el log.';
  }
  if (error instanceof Anthropic.APIError) {
    return `Claude respondió con un error (${error.status ?? '?'}). Detalle en el log.`;
  }
  return 'Algo falló al pensar la respuesta. Detalle en el log.';
}
