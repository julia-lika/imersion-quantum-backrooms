// Geometria estática do Level 0, gerada como arrays simples (sem THREE) para
// poder ser testada no Node. Só as faces visíveis das paredes são emitidas:
// faces entre duas células sólidas nunca aparecem e não custam nada no Quest.

const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function createBuffers() {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

// Quad vertical virado para `normal`, com UV em coordenadas de mundo para que o
// papel de parede continue sem emendas de uma célula para a outra.
function pushWallQuad(buffers, { cx, cz, nx, nz, halfWidth, bottom, top, tile }) {
  const rightX = nz;
  const rightZ = -nx;
  const base = buffers.positions.length / 3;

  [[-1, bottom], [1, bottom], [1, top], [-1, top]].forEach(([side, y]) => {
    const x = cx + rightX * halfWidth * side;
    const z = cz + rightZ * halfWidth * side;
    buffers.positions.push(x, y, z);
    buffers.normals.push(nx, 0, nz);
    buffers.uvs.push((x * rightX + z * rightZ) / tile, y / tile);
  });

  buffers.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

// Parede com o vão da porta: faixas à esquerda e à direita e uma verga em cima.
function pushDoorwayFrame(walls, baseboards, {
  cx, cz, nx, nz, half, height, tile, doorWidth, doorHeight, baseboardHeight, baseboardInset,
}) {
  const rightX = nz;
  const rightZ = -nx;
  const doorHalf = doorWidth / 2;
  const sideHalf = (half - doorHalf) / 2;
  const sideOffset = doorHalf + sideHalf;

  [-1, 1].forEach((side) => {
    const sx = cx + rightX * sideOffset * side;
    const sz = cz + rightZ * sideOffset * side;
    pushWallQuad(walls, { cx: sx, cz: sz, nx, nz, halfWidth: sideHalf, bottom: 0, top: height, tile });
    pushWallQuad(baseboards, {
      cx: sx + nx * baseboardInset,
      cz: sz + nz * baseboardInset,
      nx,
      nz,
      halfWidth: sideHalf,
      bottom: 0,
      top: baseboardHeight,
      tile,
    });
  });
  pushWallQuad(walls, { cx, cz, nx, nz, halfWidth: doorHalf, bottom: doorHeight, top: height, tile });
}

export function buildWallGeometry(maze, {
  origin,
  cellSize,
  height,
  tile = 1,
  isStatic = () => true,
  baseboardHeight = 0.11,
  baseboardInset = 0.015,
  // Vão da porta: { x, z } da célula livre e { dx, dz } apontando para a parede.
  doorway = null,
  doorWidth = 0.98,
  doorHeight = 2.19,
}) {
  const walls = createBuffers();
  const baseboards = createBuffers();
  const half = cellSize / 2;
  const solid = (x, z) => maze[z]?.[x] === '#' && isStatic(x, z);

  maze.forEach((row, z) => {
    row.forEach((cell, x) => {
      if (!solid(x, z)) return;

      DIRECTIONS.forEach(([dx, dz]) => {
        const neighbor = maze[z + dz]?.[x + dx];
        if (neighbor === undefined || solid(x + dx, z + dz)) return;

        const cx = origin + x * cellSize;
        const cz = origin + z * cellSize;
        const isDoorway = doorway && doorway.wall &&
          x === doorway.x + doorway.wall.dx && z === doorway.z + doorway.wall.dz &&
          dx === -doorway.wall.dx && dz === -doorway.wall.dz;
        if (isDoorway) {
          pushDoorwayFrame(walls, baseboards, {
            cx: cx + dx * half, cz: cz + dz * half, nx: dx, nz: dz,
            half, height, tile, doorWidth, doorHeight, baseboardHeight, baseboardInset,
          });
          return;
        }
        pushWallQuad(walls, {
          cx: cx + dx * half, cz: cz + dz * half, nx: dx, nz: dz,
          halfWidth: half, bottom: 0, top: height, tile,
        });
        pushWallQuad(baseboards, {
          cx: cx + dx * (half + baseboardInset),
          cz: cz + dz * (half + baseboardInset),
          nx: dx,
          nz: dz,
          halfWidth: half + baseboardInset,
          bottom: 0,
          top: baseboardHeight,
          tile,
        });
      });
    });
  });

  return { walls, baseboards };
}

// Luminárias fluorescentes em grade no teto, só sobre células livres.
// Algumas ficam apagadas (cor escura), como nas fotos do Level 0.
export function buildLightPanels(maze, {
  origin,
  cellSize,
  height,
  spacing = 3,
  offset = 2,
  panelSize = 0.92,
  random = Math.random,
  offChance = 0.1,
}) {
  const buffers = createBuffers();
  const fixtures = [];
  const half = panelSize / 2;
  const y = height - 0.02;

  maze.forEach((row, z) => {
    row.forEach((cell, x) => {
      if (cell !== '.' || (x - offset) % spacing !== 0 || (z - offset) % spacing !== 0) return;

      const cx = origin + x * cellSize;
      const cz = origin + z * cellSize;
      const on = random() >= offChance;
      const shade = on ? 1 : 0.12;
      const base = buffers.positions.length / 3;

      [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]].forEach(([sx, sz, u, v]) => {
        buffers.positions.push(cx + sx * half, y, cz + sz * half);
        buffers.normals.push(0, -1, 0);
        buffers.uvs.push(u, v);
        buffers.colors.push(shade, shade, shade);
      });
      // Virado para baixo: ordem horária vista de cima = anti-horária vista de baixo.
      buffers.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      if (on) fixtures.push({ x: cx, z: cz });
    });
  });

  return { panels: buffers, fixtures };
}

// Quadrados horizontais virados para cima, um por célula (a água rasa das
// Poolrooms). UV em coordenadas de mundo para a textura não ter emenda.
export function buildFloorQuads(cells, {
  origin,
  cellSize,
  y = 0,
  uvScale = 0.5,
  // Opcional: (x, z, sx, sz) -> [r, g, b] por vértice (cada canto da célula).
  colorAt = null,
}) {
  const buffers = createBuffers();
  const half = cellSize / 2;

  cells.forEach(({ x, z }) => {
    const cx = origin + x * cellSize;
    const cz = origin + z * cellSize;
    const base = buffers.positions.length / 3;
    [[-1, 1], [1, 1], [1, -1], [-1, -1]].forEach(([sx, sz]) => {
      const px = cx + sx * half;
      const pz = cz + sz * half;
      buffers.positions.push(px, y, pz);
      buffers.normals.push(0, 1, 0);
      buffers.uvs.push(px * uvScale, -pz * uvScale);
      if (colorAt) buffers.colors.push(...colorAt(x, z, sx, sz));
    });
    // Anti-horária vista de cima (normal para +Y).
    buffers.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return buffers;
}

// Lajes baixas (pontes de azulejo sobre os canais das Poolrooms): tampo e 4
// lados por célula, com UV em metros (1 repetição da textura por metro).
export function buildSlabs(cells, {
  origin,
  cellSize,
  size = 0.92,
  top = 0.09,
}) {
  const buffers = createBuffers();
  const half = (cellSize * size) / 2;
  const quad = (corners, normal) => {
    const base = buffers.positions.length / 3;
    corners.forEach(([x, y, z, u, v]) => {
      buffers.positions.push(x, y, z);
      buffers.normals.push(...normal);
      buffers.uvs.push(u, v);
    });
    buffers.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  cells.forEach(({ x, z }) => {
    const cx = origin + x * cellSize;
    const cz = origin + z * cellSize;
    const [x0, x1, z0, z1] = [cx - half, cx + half, cz - half, cz + half];
    quad([[x0, top, z1, x0, -z1], [x1, top, z1, x1, -z1], [x1, top, z0, x1, -z0], [x0, top, z0, x0, -z0]], [0, 1, 0]);
    quad([[x0, 0, z1, x0, 0], [x1, 0, z1, x1, 0], [x1, top, z1, x1, top], [x0, top, z1, x0, top]], [0, 0, 1]);
    quad([[x1, 0, z0, x1, 0], [x0, 0, z0, x0, 0], [x0, top, z0, x0, top], [x1, top, z0, x1, top]], [0, 0, -1]);
    quad([[x1, 0, z1, z1, 0], [x1, 0, z0, z0, 0], [x1, top, z0, z0, top], [x1, top, z1, z1, top]], [1, 0, 0]);
    quad([[x0, 0, z0, z0, 0], [x0, 0, z1, z1, 0], [x0, top, z1, z1, top], [x0, top, z0, z0, top]], [-1, 0, 0]);
  });
  return buffers;
}

// Borda de piscina (Poolrooms): meio-fio baixo de azulejo em toda aresta entre
// água e chão seco, para a piscina ler como um buraco fundo e não um tapete.
// `swim` é o Set "x,z" das células de água (com pontes).
export function buildPoolCoping(swim, {
  origin,
  cellSize,
  width = 0.16,
  height = 0.07,
}) {
  const boxes = [];
  const half = cellSize / 2;
  swim.forEach((key) => {
    const [x, z] = key.split(',').map(Number);
    DIRECTIONS.forEach(([dx, dz]) => {
      if (swim.has(`${x + dx},${z + dz}`)) return;
      const cx = origin + x * cellSize + dx * (half - width / 2);
      const cz = origin + z * cellSize + dz * (half - width / 2);
      // Caixa ao longo da aresta (comprimento = célula inteira).
      const sx = dx ? width / 2 : half;
      const sz = dz ? width / 2 : half;
      boxes.push({ cx, cz, sx, sz });
    });
  });
  const buffers = createBuffers();
  const quad = (corners, normal) => {
    const base = buffers.positions.length / 3;
    corners.forEach(([px, py, pz, u, v]) => {
      buffers.positions.push(px, py, pz);
      buffers.normals.push(...normal);
      buffers.uvs.push(u, v);
    });
    buffers.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const top = height;
  boxes.forEach(({ cx, cz, sx, sz }) => {
    const [x0, x1, z0, z1] = [cx - sx, cx + sx, cz - sz, cz + sz];
    quad([[x0, top, z1, x0, -z1], [x1, top, z1, x1, -z1], [x1, top, z0, x1, -z0], [x0, top, z0, x0, -z0]], [0, 1, 0]);
    quad([[x0, 0, z1, x0, 0], [x1, 0, z1, x1, 0], [x1, top, z1, x1, top], [x0, top, z1, x0, top]], [0, 0, 1]);
    quad([[x1, 0, z0, x1, 0], [x0, 0, z0, x0, 0], [x0, top, z0, x0, top], [x1, top, z0, x1, top]], [0, 0, -1]);
    quad([[x1, 0, z1, z1, 0], [x1, 0, z0, z0, 0], [x1, top, z0, z0, top], [x1, top, z1, z1, top]], [1, 0, 0]);
    quad([[x0, 0, z0, z0, 0], [x0, 0, z1, z1, 0], [x0, top, z1, z1, top], [x0, top, z0, z0, top]], [-1, 0, 0]);
  });
  return buffers;
}
