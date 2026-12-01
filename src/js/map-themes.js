// Mapas do modo solo. O labirinto é o mesmo (gerado pelas medições quânticas);
// o mapa só troca o visual: texturas, luz, névoa e objetos espalhados.
//
// - backrooms: o Level 0 de sempre (carpete, papel de parede amarelo).
// - poolrooms: Level 37, azulejo branco, luz fria e água rasa nas salas abertas
//   (pacote "Backrooms Level 37 Poolrooms", Cenji).
//
// O lobby e o modo cooperativo continuam sempre no visual das Backrooms.

export const DEFAULT_MAP = 'backrooms';

export const MAP_THEMES = {
  backrooms: {
    id: 'backrooms',
    label: 'BACKROOMS',
    subtitle: 'NÍVEL 0',
    wallTexture: 'assets/textures/level0/wallpaper-color.jpg',
    wallTile: 0.8,
    baseboardColor: '#5e5030',
    lightPanel: { texture: 'assets/textures/level0/light-panel.jpg', color: '#d8c592' },
    floor: {
      src: '#floor-texture', repeat: '20 20', normalMap: '#floor-normal', normalTextureRepeat: '20 20',
      normalScale: '0.6 0.6', roughness: 1, metalness: 0, color: '#ffffff',
    },
    ceiling: { texture: '#ceiling-texture', repeat: '50 50' },
    superposedTexture: '#wall-texture',
    ambient: { color: '#c9b27a', intensity: 0.16 },
    hemisphere: { color: '#e8d6a0', groundColor: '#2a2210', intensity: 0.14 },
    fixtureColor: '#ffe7a8',
    fogColor: '#0a0805',
    skyColor: '#0a0805',
    water: false,
  },
  poolrooms: {
    id: 'poolrooms',
    label: 'POOLROOMS',
    subtitle: 'NÍVEL 37',
    wallTexture: 'assets/textures/poolrooms/tile-color.png',
    // A textura tem 4x4 azulejos de 25 cm: 1 repetição por metro.
    wallTile: 1,
    baseboardColor: '#8f9a96',
    lightPanel: { texture: null, color: '#e8f7ff' },
    floor: {
      src: '#pool-tile-texture', repeat: '40 40', normalMap: '#pool-tile-normal', normalTextureRepeat: '40 40',
      normalScale: '0.5 0.5', roughness: 0.35, metalness: 0, color: '#d7e4e2',
    },
    ceiling: { texture: '#pool-tile-texture', repeat: '60 60' },
    superposedTexture: '#pool-tile-texture',
    ambient: { color: '#bfe3ea', intensity: 0.2 },
    hemisphere: { color: '#e4f6ff', groundColor: '#0f3634', intensity: 0.18 },
    fixtureColor: '#e6f6ff',
    fogColor: '#06110f',
    skyColor: '#06110f',
    water: true,
  },
};

export function normalizeMapId(id) {
  return Object.hasOwn(MAP_THEMES, id) ? id : DEFAULT_MAP;
}

export function mapTheme(id) {
  return MAP_THEMES[normalizeMapId(id)];
}

// Qual visual o andar usa: só o modo solo, fora do lobby, troca de mapa.
export function themeForFloor({ map, floor, solo }) {
  return solo && floor > 0 ? normalizeMapId(map) : DEFAULT_MAP;
}

// Células com água rasa: as salas abertas (qubit = 1) do andar. Se nenhuma
// região estiver aberta, a maior região vira a piscina, para todo andar ter água.
export function waterCells(maze, regions = []) {
  const open = regions.filter((region) => region.bit === '1');
  const area = (r) => (r.maxX - r.minX + 1) * (r.maxZ - r.minZ + 1);
  const pools = open.length ? open : [...regions].sort((a, b) => area(b) - area(a)).slice(0, 1);
  const cells = [];
  maze.forEach((row, z) => {
    row.forEach((cell, x) => {
      if (cell !== '.') return;
      // A entrada do andar fica seca.
      if (x <= 2 && z <= 2) return;
      if (pools.some((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ)) cells.push({ x, z });
    });
  });
  return cells;
}

// Piscinas fundas das Poolrooms: o jogador NÃO entra na água. Só o miolo das
// salas abertas vira piscina; a faixa de 1 célula junto das paredes fica seca
// (borda para andar), assim como a entrada, as posições da porta, os itens e
// `keepDry`. Depois, se alguma parte seca ficou isolada pela água, abre-se uma
// passarela seca (o caminho que atravessa menos água) até ela: toda célula seca
// continua alcançável a pé a partir da entrada.
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N8 = [...N4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function planPools(maze, regions = [], { keepDry = [], start = { x: 1, z: 1 }, minPool = 3 } = {}) {
  const key = (x, z) => `${x},${z}`;
  const free = (x, z) => maze[z]?.[x] === '.';
  const forced = new Set(keepDry.filter(Boolean).map(({ x, z }) => key(x, z)));
  forced.add(key(start.x, start.z));
  const water = new Set();
  waterCells(maze, regions).forEach(({ x, z }) => {
    if (forced.has(key(x, z))) return;
    if (!N8.every(([dx, dz]) => free(x + dx, z + dz))) return;
    water.add(key(x, z));
  });

  // Poças pequenas demais parecem buracos: viram chão seco.
  const seen = new Set();
  [...water].forEach((cell) => {
    if (seen.has(cell)) return;
    const group = [cell];
    seen.add(cell);
    for (let i = 0; i < group.length; i += 1) {
      const [x, z] = group[i].split(',').map(Number);
      N4.forEach(([dx, dz]) => {
        const next = key(x + dx, z + dz);
        if (water.has(next) && !seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
      });
    }
    if (group.length < minPool) group.forEach((c) => water.delete(c));
  });

  // Canais: liga todas as piscinas pelo caminho mais curto, para o monstro da
  // água nadar pelo andar inteiro atrás do jogador. A entrada, as portas e os
  // itens nunca viram canal.
  connectPools(maze, water, (x, z) => !forced.has(key(x, z)) && !(x <= 2 && z <= 2));

  // Onde a água isolaria parte do chão seco, a célula vira PONTE: o jogador
  // anda por cima e o monstro passa por baixo (continua sendo água para ele).
  const bridges = new Set();
  ensureDryPaths(maze, water, start, bridges);
  water.bridges = bridges;
  return water;
}

function waterGroups(water) {
  const groups = [];
  const seen = new Set();
  [...water].forEach((cell) => {
    if (seen.has(cell)) return;
    const group = [cell];
    seen.add(cell);
    for (let i = 0; i < group.length; i += 1) {
      const [x, z] = group[i].split(',').map(Number);
      N4.forEach(([dx, dz]) => {
        const next = `${x + dx},${z + dz}`;
        if (water.has(next) && !seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
      });
    }
    groups.push(group);
  });
  return groups;
}

// Árvore de canais (Prim): a partir de uma piscina, abre o canal mais curto até
// a piscina mais próxima ainda solta, até todas estarem ligadas.
export function connectPools(maze, water, allowed = () => true) {
  const groups = waterGroups(water);
  if (groups.length < 2) return water;
  const owner = new Map();
  groups.forEach((group, index) => group.forEach((cell) => owner.set(cell, index)));
  const linked = new Set([0]);
  while (linked.size < groups.length) {
    const sources = [...water].filter((cell) => linked.has(owner.get(cell)));
    const parent = new Map(sources.map((cell) => [cell, null]));
    const queue = [...sources];
    let hit = null;
    for (let i = 0; i < queue.length && !hit; i += 1) {
      const [x, z] = queue[i].split(',').map(Number);
      for (const [dx, dz] of N4) {
        const nx = x + dx;
        const nz = z + dz;
        const k = `${nx},${nz}`;
        if (parent.has(k) || maze[nz]?.[nx] !== '.') continue;
        const other = owner.get(k);
        if (other !== undefined && !linked.has(other)) {
          parent.set(k, queue[i]);
          hit = k;
          break;
        }
        if (!allowed(nx, nz)) continue;
        parent.set(k, queue[i]);
        queue.push(k);
      }
    }
    if (!hit) break;
    const reached = owner.get(hit);
    for (let k = parent.get(hit); k && !water.has(k); k = parent.get(k)) {
      water.add(k);
      owner.set(k, reached);
    }
    linked.add(reached);
    // A piscina recém-ligada e o canal passam a contar como "ligados".
    [...water].forEach((cell) => { if (owner.get(cell) === reached) owner.set(cell, 0); });
    linked.add(0);
  }
  return water;
}

// Garante que toda célula seca é alcançável da entrada sem pisar na água,
// secando o mínimo de água possível (busca 0-1: andar na água custa 1).
export function ensureDryPaths(maze, water, start = { x: 1, z: 1 }, bridges = null) {
  const key = (x, z) => `${x},${z}`;
  const free = (x, z) => maze[z]?.[x] === '.';
  for (let guard = 0; guard < 200; guard += 1) {
    const reached = new Set([key(start.x, start.z)]);
    const queue = [[start.x, start.z]];
    for (let i = 0; i < queue.length; i += 1) {
      const [x, z] = queue[i];
      N4.forEach(([dx, dz]) => {
        const k = key(x + dx, z + dz);
        if (!free(x + dx, z + dz) || water.has(k) || reached.has(k)) return;
        reached.add(k);
        queue.push([x + dx, z + dz]);
      });
    }
    const cost = new Map([...reached].map((k) => [k, 0]));
    const parent = new Map();
    const deque = [...reached];
    while (deque.length) {
      const current = deque.shift();
      const [x, z] = current.split(',').map(Number);
      N4.forEach(([dx, dz]) => {
        const nx = x + dx;
        const nz = z + dz;
        const k = key(nx, nz);
        if (!free(nx, nz)) return;
        const c = cost.get(current) + (water.has(k) ? 1 : 0);
        if (cost.has(k) && cost.get(k) <= c) return;
        cost.set(k, c);
        parent.set(k, current);
        if (water.has(k)) deque.push(k);
        else deque.unshift(k);
      });
    }
    // Parte seca isolada (alcançável só atravessando água): seca o caminho.
    let target = null;
    maze.forEach((row, z) => row.forEach((cell, x) => {
      const k = key(x, z);
      if (!target && cell === '.' && !water.has(k) && !reached.has(k) && cost.has(k)) target = k;
    }));
    if (!target) return water;
    for (let k = target; k && !reached.has(k); k = parent.get(k)) {
      if (water.delete(k)) bridges?.add(k);
    }
  }
  return water;
}

// Profundidade aparente da água "sem fundo": cada célula de água ganha a
// distância (em células) até a borda seca mais próxima. Um canto vale o menor
// valor das 4 células que o tocam, então a borda é 0 e o meio da piscina fundo.
// Devolve (x, z, sx, sz) -> tom de 0 (abismo) a 1 (borda).
export function waterShade(cells, { edge = 1, falloff = 0.85 } = {}) {
  const depth = new Map(cells.map(({ x, z }) => [`${x},${z}`, Infinity]));
  const queue = [];
  cells.forEach(({ x, z }) => {
    const nearDry = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !depth.has(`${x + dx},${z + dz}`));
    if (nearDry) {
      depth.set(`${x},${z}`, 1);
      queue.push([x, z]);
    }
  });
  for (let head = 0; head < queue.length; head += 1) {
    const [x, z] = queue[head];
    const next = depth.get(`${x},${z}`) + 1;
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dz]) => {
      const key = `${x + dx},${z + dz}`;
      if (depth.has(key) && depth.get(key) > next) {
        depth.set(key, next);
        queue.push([x + dx, z + dz]);
      }
    });
  }
  const cellDepth = (x, z) => depth.get(`${x},${z}`) ?? 0;
  return (x, z, sx, sz) => {
    const d = Math.min(cellDepth(x, z), cellDepth(x + sx, z), cellDepth(x, z + sz), cellDepth(x + sx, z + sz));
    return edge * Math.exp(-falloff * d);
  };
}

if (typeof window !== 'undefined') {
  window.quantumMapThemes = {
    MAP_THEMES, DEFAULT_MAP, normalizeMapId, mapTheme, themeForFloor, waterCells, waterShade, planPools, ensureDryPaths, connectPools,
  };
}
