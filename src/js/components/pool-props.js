// Objetos das Poolrooms (pacote "Backrooms Level 37 Poolrooms", Cenji):
// arandelas e grades de ventilação nas paredes, bancos de azulejo encostados e
// ralos no chão. Só aparecem nos andares do mapa Poolrooms; a cada andar novo
// tudo é redistribuído (mesma ideia do scatter-props das Backrooms).
//
// Os modelos têm o pivô num canto e a frente para +Z: `center` desloca o pivô
// para o meio e `inset` afasta a peça da parede (a parte de trás fica em -Z).
const POOL_DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const POOL_PIECES = [
  { model: '#pool-wall-light-model', count: 9, wall: true, center: 0.25, height: 2.15, inset: 0.085 },
  { model: '#pool-wall-vent-model', count: 3, wall: true, center: 0.375, height: 0.25, inset: 0.04 },
  { model: '#pool-bench-model', count: 3, wall: true, center: 1, height: 0, inset: 0.67, long: true },
  { model: '#pool-drain-model', count: 5, wall: false, center: 0, height: 0.002, inset: 0 },
];

AFRAME.registerComponent('pool-props', {
  init() {
    this.slots = POOL_PIECES.flatMap((piece) => Array.from({ length: piece.count }, () => {
      const el = document.createElement('a-entity');
      el.setAttribute('gltf-model', piece.model);
      el.dataset.poolPiece = piece.model.slice(1);
      el.object3D.visible = false;
      this.el.appendChild(el);
      return { el, piece };
    }));
    this.detail = null;
    this.onWorld = ({ detail }) => {
      this.detail = detail || {};
      this.place();
    };
    this.onShift = ({ detail }) => this.hideInSector(detail?.sector);
    this.el.sceneEl.addEventListener('maze-world-updated', this.onWorld);
    this.el.sceneEl.addEventListener('maze-region-shifted', this.onShift);
  },

  remove() {
    this.el.sceneEl.removeEventListener('maze-world-updated', this.onWorld);
    this.el.sceneEl.removeEventListener('maze-region-shifted', this.onShift);
    this.slots.forEach(({ el }) => el.parentNode?.removeChild(el));
  },

  active() {
    return window.quantumPlayer?.mapTheme === 'poolrooms' && !this.detail?.lobby;
  },

  hideInSector(sector) {
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    if (!world || !physics || !sector) return;
    this.slots.forEach(({ el }) => {
      const { x, z } = physics.worldToCell(world, el.object3D.position.x, el.object3D.position.z);
      if (x >= sector.minX - 1 && x <= sector.maxX + 1 && z >= sector.minZ - 1 && z <= sector.maxZ + 1) {
        el.object3D.visible = false;
      }
    });
  },

  createRandom(text) {
    let seed = 37;
    for (const char of text) seed = (seed * 31 + char.charCodeAt(0)) % 4294967296;
    return () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
  },

  place() {
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    this.slots.forEach(({ el }) => { el.object3D.visible = false; });
    if (!world || !physics || !this.active()) return;

    const stairs = this.detail?.stairs;
    const items = this.detail?.items || [];
    const { maze } = world;
    const random = this.createRandom(maze.map((row) => row.join('')).join(''));
    const cells = [];
    maze.forEach((row, z) => {
      row.forEach((cell, x) => {
        // Nada na piscina funda: os objetos ficam na borda seca.
        if (cell !== '.' || (x <= 2 && z <= 2) || world.water?.has(`${x},${z}`) || world.bridges?.has(`${x},${z}`)) return;
        if (stairs && Math.abs(stairs.x - x) + Math.abs(stairs.z - z) <= 1) return;
        if (items.some((item) => item.x === x && item.z === z)) return;
        const walls = POOL_DIRECTIONS.filter(([dx, dz]) => (
          maze[z + dz]?.[x + dx] === '#' && !world.superposed.has(`${x + dx},${z + dz}`)
        ));
        cells.push({ x, z, walls, order: random() });
      });
    });
    cells.sort((a, b) => a.order - b.order);

    const used = new Set();
    const half = world.cellSize / 2;
    let placed = 0;
    const free = (x, z) => maze[z]?.[x] === '.' && !used.has(`${x},${z}`) && !world.water?.has(`${x},${z}`) && !world.bridges?.has(`${x},${z}`);
    // Banco (2 m x 0,65 m): só numa sala, com parede contínua de 3 células atrás
    // e chão seco na frente, para não fechar um corredor nem a borda da piscina.
    const benchWall = (cell) => cell.walls.find(([dx, dz]) => {
      const [lx, lz] = [dz, dx];
      return free(cell.x - dx, cell.z - dz)
        && [-1, 1].every((side) => free(cell.x + lx * side, cell.z + lz * side)
          && maze[cell.z + lz * side + dz]?.[cell.x + lx * side + dx] === '#');
    });
    this.slots.forEach(({ el, piece }) => {
      const cell = cells.find((c) => !used.has(`${c.x},${c.z}`)
        && (!piece.wall || c.walls.length) && (!piece.long || benchWall(c)));
      if (!cell) return;
      used.add(`${cell.x},${cell.z}`);
      const center = physics.cellToWorld(world, cell.x, cell.z);
      let px = center.x;
      let pz = center.z;
      let facing = random() * Math.PI * 2;
      if (piece.wall) {
        const [dx, dz] = piece.long ? benchWall(cell) : cell.walls[Math.floor(random() * cell.walls.length)];
        if (piece.long) [-1, 1].forEach((side) => used.add(`${cell.x + dz * side},${cell.z + dx * side}`));
        facing = Math.atan2(-dx, -dz);
        px += dx * (half - piece.inset);
        pz += dz * (half - piece.inset);
      }
      // Pivô no canto: volta metade da largura ao longo do eixo X local.
      px -= Math.cos(facing) * piece.center;
      pz += Math.sin(facing) * piece.center;
      el.object3D.position.set(px, piece.height, pz);
      el.object3D.rotation.set(0, facing, 0);
      el.object3D.visible = true;
      placed += 1;
    });
    console.info(`[pool-props] ${placed} objetos das Poolrooms distribuídos`);
  },
});
