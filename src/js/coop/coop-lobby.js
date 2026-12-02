// Lobby no modo duo: só ficam as mesas de estação que ainda têm algo para
// pegar. As outras somem e o chão delas fica livre para andar.
// Estações (centro da mesa em células) e as células que cada mesa ocupa.
const STATIONS = [
  { z: 4.2, cells: [[1, 4], [1, 5]] }, // Q-LINK
  { z: 6.7, cells: [[1, 6], [1, 7]] }, // Visor Zeta
  { z: 9.2, cells: [[1, 9], [1, 10]] }, // QPS
];

export function keepStations(keep = []) {
  const world = window.quantumWorld;
  if (!world || window.quantumPlayer?.floor !== 0) return;
  STATIONS.forEach(({ z, cells }) => {
    const kept = keep.some((value) => Math.abs(value - z) < 0.01);
    if (kept) return;
    cells.forEach(([x, cz]) => {
      if (world.maze?.[cz]?.[x] === 'F') world.maze[cz][x] = '.';
    });
  });
  document.querySelectorAll('[lobby-furniture]').forEach((el) => {
    el.object3D.children.forEach((group) => {
      const z = group.userData?.stationZ;
      if (z == null) return;
      group.visible = keep.some((value) => Math.abs(value - z) < 0.01);
    });
  });
}

export const STATION_Z = { qlink: 4.2, visor: 6.7, qps: 9.2 };
