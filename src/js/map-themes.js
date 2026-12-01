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
  window.quantumMapThemes = { MAP_THEMES, DEFAULT_MAP, normalizeMapId, mapTheme, themeForFloor, waterCells, waterShade };
}
