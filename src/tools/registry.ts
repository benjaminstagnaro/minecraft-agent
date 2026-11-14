import { collectBlockTool } from './collectBlock.js';
import { craftItemTool } from './craftItem.js';
import { placeBlockTool } from './placeBlock.js';
import { getStatusTool } from './getStatus.js';
import { goToTool } from './goTo.js';
import { lookAroundTool } from './lookAround.js';
import type { Tool } from './types.js';

/**
 * Todas las herramientas del bot. En la etapa 3 esta lista se le entrega a Claude
 * (nombre + descripción + JSON Schema de los parámetros).
 */
export const TOOLS = [
  getStatusTool,
  lookAroundTool,
  collectBlockTool,
  craftItemTool,
  placeBlockTool,
  goToTool,
] as const satisfies readonly Tool[];
