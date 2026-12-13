import { Vec3 } from 'vec3';
import { describe, expect, it } from 'vitest';
import { ALL_LOGS, resolveBlockGroup } from '../src/bot/names.js';
import {
  DEEP_WATER_PENALTY,
  isLiquidBlock,
  WATER_PENALTY,
  waterPenalty,
} from '../src/bot/pathing.js';
import {
  cellsUnderFeet,
  isLogName,
  connectedBlocks,
  digHazard,
  exposure,
  isNaturalLog,
  neighbors26,
  pickNextTarget,
  positionsInColumn,
  scaffoldToClear,
  treeLeftNote,
  type BlockInfo,
  type BlockLookup,
} from '../src/tools/collectBlock.js';

/** Mundo de mentira: un mapa "x,y,z" → bloque. Lo demás es aire. */
function world(blocks: Record<string, BlockInfo>): BlockLookup {
  return (x, y, z) => blocks[`${x},${y},${z}`] ?? { name: 'air', properties: {} };
}
const log = { name: 'oak_log', properties: { axis: 'y' } };
const naturalLeaves = { name: 'oak_leaves', properties: { persistent: false, distance: 1 } };
const placedLeaves = { name: 'oak_leaves', properties: { persistent: true, distance: 7 } };

describe('isNaturalLog: no talar construcciones', () => {
  it('un árbol natural (troncos + copa de hojas naturales) se puede talar', () => {
    const tree = world({
      '0,64,0': log,
      '0,65,0': log,
      '0,66,0': log,
      '0,67,0': log,
      '1,67,0': naturalLeaves,
      '0,68,0': naturalLeaves,
    });
    // Desde el tronco de abajo: sube por la columna y encuentra la copa.
    expect(isNaturalLog(0, 64, 0, tree)).toBe(true);
    expect(isNaturalLog(0, 66, 0, tree)).toBe(true);
  });

  it('un pilar de troncos sin hojas (ej: la esquina de una casa) NO se tala', () => {
    const house = world({ '0,64,0': log, '0,65,0': log, '0,66,0': log });
    expect(isNaturalLog(0, 64, 0, house)).toBe(false);
  });

  it('troncos con hojas puestas por un jugador (persistent=true) NO se talan', () => {
    const decoration = world({ '0,64,0': log, '0,65,0': log, '0,66,0': placedLeaves });
    expect(isNaturalLog(0, 64, 0, decoration)).toBe(false);
  });

  it('hojas naturales demasiado lejos de la copa no cuentan', () => {
    const farLeaves = world({ '0,64,0': log, '5,64,0': naturalLeaves });
    expect(isNaturalLog(0, 64, 0, farLeaves)).toBe(false);
  });

  it('positionsInColumn agrupa los troncos de un mismo árbol (misma x, z)', () => {
    const at = (x: number, y: number, z: number) => ({ x, z, toString: () => `${x},${y},${z}` });
    const candidates = [at(0, 64, 0), at(0, 65, 0), at(3, 64, 0), at(0, 66, 0)];
    expect(positionsInColumn(0, 0, candidates)).toEqual(['0,64,0', '0,65,0', '0,66,0']);
  });

  it('connectedBlocks encuentra el resto del árbol (incluye ramas en diagonal) y no salta al vecino', () => {
    // Árbol A: columna en (0, 64..67, 0) con una rama diagonal en (1, 68, 1).
    // Árbol B: columna en (4, 64..66, 0), separado por 3 bloques de aire.
    const logs = new Set([
      '0,64,0',
      '0,65,0',
      '0,66,0',
      '0,67,0',
      '1,68,1',
      '4,64,0',
      '4,65,0',
      '4,66,0',
    ]);
    const isLog = (x: number, y: number, z: number) => logs.has(`${x},${y},${z}`);
    // Acabamos de talar (0, 64, 0): lo que queda conectado es el árbol A sin ese tronco.
    logs.delete('0,64,0');
    const rest = connectedBlocks(neighbors26(0, 64, 0), isLog);
    expect([...rest].sort()).toEqual(['0,65,0', '0,66,0', '0,67,0', '1,68,1']);
  });

  it('pickNextTarget termina el árbol actual (de abajo hacia arriba) antes de ir al más cercano', () => {
    const here = new Vec3(2, 64, 0);
    const block = (x: number, y: number, z: number) => ({ position: new Vec3(x, y, z) });
    const treeA = [block(0, 67, 0), block(0, 65, 0)];
    const treeBNear = block(3, 64, 0); // más cerca que los troncos altos del árbol A
    const current = new Set(['0,65,0', '0,67,0']);
    expect(pickNextTarget([...treeA, treeBNear], here, current)?.position.y).toBe(65);
    // Sin árbol actual: el más cercano.
    expect(pickNextTarget([...treeA, treeBNear], here, new Set())).toBe(treeBNear);
  });

  it('reconoce troncos y descarta los descortezados', () => {
    expect(isLogName('birch_log')).toBe(true);
    expect(isLogName('stripped_oak_log')).toBe(false);
    expect(isLogName('oak_planks')).toBe(false);
  });
});

describe('exposure: picar como un jugador (a la vista y sin agua al lado)', () => {
  /** Mundo de mentira por nombres: lo que no está en el mapa es piedra. */
  const at = (cells: Record<string, string>) => {
    const name = (x: number, y: number, z: number): string => cells[`${x},${y},${z}`] ?? 'stone';
    return {
      isOpen: (x: number, y: number, z: number) => name(x, y, z) === 'air',
      isLiquid: (x: number, y: number, z: number) =>
        isLiquidBlock({ name: name(x, y, z), properties: {} }),
    };
  };

  it('enterrado (rodeado de bloques): no se pica, lo que suelta quedaría atrapado', () => {
    const { isOpen, isLiquid } = at({});
    expect(exposure(0, 60, 0, isOpen, isLiquid)).toBe('buried');
  });

  it('con una cara al aire: se puede picar', () => {
    const { isOpen, isLiquid } = at({ '0,61,0': 'air' });
    expect(exposure(0, 60, 0, isOpen, isLiquid)).toBe('exposed');
  });

  it('grava del fondo de un lago (agua encima): nunca, aunque tenga aire al lado', () => {
    const { isOpen, isLiquid } = at({ '0,61,0': 'water', '1,60,0': 'air' });
    expect(exposure(0, 60, 0, isOpen, isLiquid)).toBe('wet');
  });

  it('lava o algas al lado también cuentan como líquido', () => {
    const lava = at({ '0,60,1': 'lava' });
    expect(exposure(0, 60, 0, lava.isOpen, lava.isLiquid)).toBe('wet');
    const algae = at({ '-1,60,0': 'seagrass' });
    expect(exposure(0, 60, 0, algae.isOpen, algae.isLiquid)).toBe('wet');
  });

  it('un bloque inundado (waterlogged) es líquido', () => {
    expect(isLiquidBlock({ name: 'oak_stairs', properties: { waterlogged: true } })).toBe(true);
    expect(isLiquidBlock({ name: 'oak_stairs', properties: { waterlogged: false } })).toBe(false);
  });
});

describe('waterPenalty: al trabajar, rodear el agua en vez de cruzarla', () => {
  // Estanque de mentira: agua en y=60 y 61 en la columna (0, 0); en (1, 0) solo en y=60.
  const water = new Set(['0,60,0', '0,61,0', '1,60,0']);
  const isLiquidAt = (x: number, y: number, z: number) => water.has(`${x},${y},${z}`);

  it('tierra firme: sin recargo', () => {
    expect(waterPenalty({ x: 5, y: 60, z: 5 }, isLiquidAt)).toBe(0);
  });

  it('agua bajita (la cabeza afuera): recargo', () => {
    expect(waterPenalty({ x: 1, y: 60, z: 0 }, isLiquidAt)).toBe(WATER_PENALTY);
  });

  it('agua profunda (la cabeza sumergida): recargo mayor', () => {
    expect(waterPenalty({ x: 0, y: 60, z: 0 }, isLiquidAt)).toBe(DEEP_WATER_PENALTY);
  });
});

describe('treeLeftNote: avisar que el árbol quedó a medias', () => {
  it('sin troncos restantes no agrega nada', () => {
    expect(treeLeftNote([])).toBe('');
  });

  it('dice cuántos quedan y la posición del más bajo (sirve para seguir con ese árbol)', () => {
    const left = [
      { x: 5, y: 206, z: 158 },
      { x: 5, y: 205, z: 158 },
      { x: 5, y: 207, z: 158 },
    ];
    expect(treeLeftNote(left)).toBe(' En ese árbol quedan 3 troncos (uno en 5 205 158).');
  });

  it('singular con un solo tronco', () => {
    expect(treeLeftNote([{ x: 1, y: 70, z: -2 }])).toBe(
      ' En ese árbol queda 1 tronco (uno en 1 70 -2).',
    );
  });
});

describe('resolveBlockGroup: español → bloques', () => {
  const known = (name: string) => ['oak_log', 'dirt', 'sand', 'cobblestone'].includes(name);

  it('"troncos" son todos los tipos de tronco', () => {
    expect(resolveBlockGroup('troncos', known)?.blocks).toEqual(ALL_LOGS);
    expect(resolveBlockGroup('tronco', known)?.blocks).toEqual(ALL_LOGS);
  });

  it('acepta una especie concreta, en singular o plural', () => {
    expect(resolveBlockGroup('troncos de roble', known)?.blocks).toEqual(['oak_log']);
    expect(resolveBlockGroup('tronco de roble', known)?.blocks).toEqual(['oak_log']);
  });

  it('"tierra" incluye el bloque de pasto (al picarlo suelta tierra)', () => {
    expect(resolveBlockGroup('tierra', known)?.blocks).toEqual(['dirt', 'grass_block']);
  });

  it('acepta IDs oficiales que existan', () => {
    expect(resolveBlockGroup('cobblestone', known)).toEqual({
      label: 'cobblestone',
      blocks: ['cobblestone'],
    });
    expect(resolveBlockGroup('minecraft:sand', known)?.blocks).toEqual(['sand']);
  });

  it('devuelve undefined si no sabe qué es', () => {
    expect(resolveBlockGroup('unicornios', known)).toBeUndefined();
  });
});

describe('digHazard (no lastimarse al picar)', () => {
  const target = { x: 0, y: 70, z: 0 };
  const names = (map: Record<string, string>) => (x: number, y: number, z: number) =>
    map[`${x},${y},${z}`];
  const solidBelow = (groundY: number) => (x: number, y: number, z: number) =>
    x === 0 && z === 0 && y <= groundY;

  it('parado encima de la punta de un árbol alto: se caería → peligroso', () => {
    const hazard = digHazard(target, { x: 0.5, y: 71, z: 0.5 }, names({}), solidBelow(64));
    expect(hazard?.kind).toBe('fall');
    expect(hazard?.message).toMatch(/me caería 6 bloques/);
  });

  it('parado encima pero con suelo cerca (caída de 2): seguro', () => {
    expect(digHazard(target, { x: 0.5, y: 71, z: 0.5 }, names({}), solidBelow(68))).toBeUndefined();
  });

  it('picando desde un costado: seguro aunque haya un precipicio', () => {
    expect(digHazard(target, { x: 1.5, y: 70, z: 0.5 }, names({}), solidBelow(0))).toBeUndefined();
  });

  it('con lava al lado: peligroso', () => {
    const hazard = digHazard(
      target,
      { x: 1.5, y: 70, z: 0.5 },
      names({ '0,70,1': 'lava' }),
      solidBelow(64),
    );
    expect(hazard?.kind).toBe('lava');
  });

  describe('picar el suelo (tierra, piedra)', () => {
    const ground = { x: 0, y: 69, z: 0 }; // a la altura bajo los pies, al lado del bot
    const feet = { x: 1.5, y: 70, z: 0.5 };

    it('sobre una cueva (aire debajo): abriría un hoyo hondo → peligroso', () => {
      // Lo de la prueba: la tierra de abajo tenía 64 bloques de vacío debajo.
      const hazard = digHazard(ground, feet, names({}), solidBelow(10));
      expect(hazard?.kind).toBe('hole');
      expect(hazard?.message).toMatch(/hoyo de 59 bloques/);
    });

    it('con suelo firme debajo: seguro (queda un hoyo de 1)', () => {
      expect(digHazard(ground, feet, names({}), solidBelow(68))).toBeUndefined();
    });

    it('un hoyo de 3 todavía es seguro (no quita vida al caer)', () => {
      expect(digHazard(ground, feet, names({}), solidBelow(66))).toBeUndefined();
    });

    it('los troncos altos no cuentan aunque tengan aire debajo', () => {
      const highLog = { x: 0, y: 75, z: 0 };
      expect(digHazard(highLog, feet, names({}), solidBelow(64))).toBeUndefined();
    });
  });
});

describe('cellsUnderFeet (qué bloques lo sostienen)', () => {
  it('centrado: solo la celda de abajo', () => {
    expect(cellsUnderFeet({ x: 10.5, y: 65, z: 3.5 })).toEqual([{ x: 10, y: 64, z: 3 }]);
  });

  it('en el borde: la caja de 0,6 toca la celda vecina', () => {
    expect(cellsUnderFeet({ x: 10.9, y: 65, z: 3.5 })).toEqual([
      { x: 10, y: 64, z: 3 },
      { x: 11, y: 64, z: 3 },
    ]);
  });

  it('coordenadas negativas', () => {
    expect(cellsUnderFeet({ x: -47.5, y: 207, z: 145.5 })).toEqual([{ x: -48, y: 206, z: 145 }]);
  });
});

describe('scaffoldToClear (bajar de su propio pilar)', () => {
  // Pilar propio de tierra en (0, 201..206, 0), suelo en y = 200. El bot está arriba (pies en 207).
  const own = new Set(['0,201,0', '0,202,0', '0,203,0', '0,204,0', '0,205,0', '0,206,0']);
  const leaves = new Set<string>();
  const solid = new Set<string>();
  const isOwn = (x: number, y: number, z: number) => own.has(`${x},${y},${z}`);
  const isLeaves = (x: number, y: number, z: number) => leaves.has(`${x},${y},${z}`);
  const isSolid = (x: number, y: number, z: number) =>
    y <= 200 || isOwn(x, y, z) || isLeaves(x, y, z) || solid.has(`${x},${y},${z}`);
  const top = { x: 0.5, y: 207, z: 0.5 };

  it('pica el bloque de abajo: cae 1 bloque', () => {
    expect(scaffoldToClear(top, isOwn, isLeaves, isSolid)).toEqual([{ x: 0, y: 206, z: 0 }]);
  });

  it('en el suelo no hace nada (no está sobre un bloque propio)', () => {
    expect(scaffoldToClear({ x: 0.5, y: 201, z: 0.5 }, isOwn, isLeaves, isSolid)).toBeUndefined();
    expect(scaffoldToClear({ x: 5.5, y: 201, z: 5.5 }, isOwn, isLeaves, isSolid)).toBeUndefined();
  });

  it('si también lo sostiene una hoja natural, pica las dos', () => {
    leaves.add('1,206,0');
    expect(scaffoldToClear({ x: 0.9, y: 207, z: 0.5 }, isOwn, isLeaves, isSolid)).toEqual([
      { x: 0, y: 206, z: 0 },
      { x: 1, y: 206, z: 0 },
    ]);
    leaves.clear();
  });

  it('no toca bloques ajenos (ej: si lo sostiene también un tronco o una pared)', () => {
    solid.add('1,206,0');
    expect(scaffoldToClear({ x: 0.9, y: 207, z: 0.5 }, isOwn, isLeaves, isSolid)).toBeUndefined();
    solid.clear();
  });

  it('nunca si la caída sería de más de 3 bloques', () => {
    // Un solo bloque propio flotando a 6 del suelo (el resto del pilar ya no existe).
    const floating = (x: number, y: number, z: number) => x === 0 && y === 206 && z === 0;
    const solidFloating = (x: number, y: number, z: number) => y <= 200 || floating(x, y, z);
    expect(scaffoldToClear(top, floating, isLeaves, solidFloating)).toBeUndefined();
  });
});
