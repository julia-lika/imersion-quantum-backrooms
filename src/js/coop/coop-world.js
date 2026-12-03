// Modo duo (cooperativo assimétrico): o estado do mundo que o OPERADOR (host)
// controla e manda para o EXPLORADOR (VR ou desktop).
//
// História: o explorador sai do lobby dele (FASE 0, só com o Visor Zeta para
// pegar), atravessa 5 FASES e chega à SALA DO OPERADOR. Em cada fase o
// labirinto o encurrala: uma IA com aprendizado por reforço (coop-rl.js)
// escolhe as jogadas, e cada jogada é QUÂNTICA: as paredes ficam em
// superposição (às vezes entre dois lugares) e colapsam pela regra de Born em
// parede ou passagem. O operador vê as jogadas antes e pode gastar a VARREDURA,
// que mede antes da hora (colapsa em passagem) e desfaz a jaula. Sempre sobra
// um caminho até a porta e as jaulas se desfazem sozinhas: é invasivo, mas
// nunca impossível.
//
// Nada aqui toca no DOM: o mesmo código roda no operador e nos testes.
import { generateLobbyMap, generateQuantumMap } from '../map-generator.js';
import { RL_ACTIONS, createAgent, rlReward, rlState } from './coop-rl.js?v=20261202-duo2';
import { pickFloorCells } from '../maze-physics.js';
import { distanceToSector } from '../decoherence.js';
import { listRegions } from '../qubit-regions.js';

export const COOP = {
  // Fases do labirinto (depois da última vem a sala do operador).
  phases: 5,
  // Primeira jogada da IA depois que o explorador entra na fase.
  firstMoveMs: 15000,
  // Intervalo entre jogadas: começa folgado e aperta a cada fase.
  moveMinGapMs: 22000,
  moveGapStepMs: 2500,
  moveGapSpreadMs: 7000,
  // Jaula: some sozinha depois deste tempo (o explorador do duo não tem Salto de Fase).
  cageLifeMs: 14000,
  // Tempo esperado por fase (s): base + por fase. Passar muito disso faz a IA aliviar.
  targetBaseSeconds: 90,
  targetPerPhaseSeconds: 30,
  // Aviso (só para o operador) antes de a IA fechar um corredor.
  blockWarnMs: 6000,
  // Aviso antes de um cerco (jaula em volta do explorador).
  cageWarnMs: 7000,
  // A cada quantas jogadas a IA tenta um cerco.
  cageEvery: 3,
  // Paredes da IA se desfazem sozinhas depois de um tempo (o andar não trava).
  wallLifeMs: 45000,
  // Onde a IA corta o caminho: entre estes passos à frente do explorador.
  cutMinSteps: 3,
  cutMaxSteps: 9,
  scanCooldownMs: 20000,
  // IA adaptativa: quanto a dupla está indo bem (0 = começo, até skillMax).
  // Sobe quando a dupla passa rápido de fase com sanidade alta e desce quando
  // sofre. Com mais habilidade: jogadas mais frequentes, aviso mais curto para
  // o operador, colapsos mais certeiros, uma parede a mais, cerco desde a fase 1
  // e contra-ataque logo depois de uma varredura (enquanto ela recarrega).
  skillMax: 1.5,
  skillUp: 0.35,
  skillDown: 0.3,
  counterAfterScanMs: 5000,
  // Quanto tempo o explorador precisa ficar fora da jaula para ela sumir.
  escapeReleaseMs: 1500,
  // Na hora de descer, o explorador precisa estar perto da porta.
  stairsRadius: 2.5,
};

const COLUMN_LETTERS = 'ABC';
const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function regionLabel(region) {
  return `${COLUMN_LETTERS[region.col] ?? '?'}${region.row + 1}`;
}

function key(x, z) {
  return `${x},${z}`;
}

// Região onde a célula está; numa linha de fronteira, a região mais próxima.
export function nearestRegion(regions, x, z) {
  let best = null;
  regions.forEach((region) => {
    const distance = distanceToSector(region, x, z);
    if (!best || distance < best.distance) best = { region, distance };
  });
  return best?.region || null;
}

// Caminho mais curto (BFS em 4 direções) de `from` até `to`; null se não houver.
export function shortestPath(maze, from, to) {
  const size = maze.length;
  const open = (x, z) => x > 0 && z > 0 && x < size - 1 && z < size - 1 && maze[z][x] !== '#';
  if (!open(from.x, from.z) || !open(to.x, to.z)) return null;
  const previous = new Map([[key(from.x, from.z), null]]);
  const queue = [from];
  while (queue.length) {
    const cell = queue.shift();
    if (cell.x === to.x && cell.z === to.z) {
      const path = [];
      for (let at = key(to.x, to.z); at; at = previous.get(at)) {
        const [x, z] = at.split(',').map(Number);
        path.unshift({ x, z });
      }
      return path;
    }
    DIRECTIONS.forEach(([dx, dz]) => {
      const next = { x: cell.x + dx, z: cell.z + dz };
      const id = key(next.x, next.z);
      if (!open(next.x, next.z) || previous.has(id)) return;
      previous.set(id, key(cell.x, cell.z));
      queue.push(next);
    });
  }
  return null;
}

// A IA escolhe onde cortar: um ponto do caminho entre cutMinSteps e cutMaxSteps
// à frente, fechado de parede a parede na perpendicular. Só vale um corte que
// ainda deixa outro caminho até a porta (a IA força desvio, não tranca o andar).
export function planBlock(maze, from, door, { protectedCells = [], band = [COOP.cutMinSteps, COOP.cutMaxSteps], all = false } = {}) {
  const path = shortestPath(maze, from, door);
  if (!path || path.length < band[0] + 3) return all ? [] : null;
  const banned = new Set(protectedCells.map((cell) => key(cell.x, cell.z)));
  const last = Math.min(band[1], path.length - 3);
  const options = [];
  for (let step = band[0]; step <= last; step += 1) {
    const cell = path[step];
    const next = path[step + 1];
    const along = { x: next.x - cell.x, z: next.z - cell.z };
    const across = { x: along.z, z: along.x };
    // Parede perpendicular ao caminho, até 2 células para cada lado.
    const cells = [cell];
    [1, -1].forEach((sign) => {
      for (let reach = 1; reach <= 2; reach += 1) {
        const x = cell.x + across.x * sign * reach;
        const z = cell.z + across.z * sign * reach;
        if (maze[z]?.[x] !== '.') break;
        cells.push({ x, z });
      }
    });
    if (cells.some((c) => banned.has(key(c.x, c.z)))) continue;
    const test = maze.map((row) => [...row]);
    cells.forEach((c) => { test[c.z][c.x] = '#'; });
    const detour = shortestPath(test, from, door);
    if (!detour) continue;
    // Prefere cortes estreitos que mais alongam o caminho.
    options.push({ cells, step, detour: detour.length - path.length, width: cells.length });
  }
  options.sort((a, b) => (b.detour - b.width) - (a.detour - a.width));
  return all ? options : options[0] || null;
}

// Caminho até a porta quando várias paredes entram juntas (as duas opções de
// uma superposição, por exemplo): só vale se ainda houver saída.
function stillOpen(maze, cells, from, door) {
  const test = maze.map((row) => [...row]);
  cells.forEach((c) => { test[c.z][c.x] = '#'; });
  return Boolean(shortestPath(test, from, door));
}

export function phaseKind(floor) {
  if (floor <= 0) return 'lobby';
  if (floor > COOP.phases) return 'arrival';
  return 'phase';
}

export function createCoopWorld({
  drawBits = () => '010110101100',
  random = Math.random,
  now = 0,
  floor = 0,
  agent = createAgent({ random }),
} = {}) {
  const world = {
    floor: 0,
    kind: 'lobby',
    bitstring: '',
    maze: [],
    size: 0,
    superposed: new Map(),
    regions: [],
    doorCandidates: [],
    itemCells: [],
    door: -1,
    measured: true,
    explorer: null,
    ghost: null,
    sanity: 100,
    pending: [],
    aiWalls: [],
    cage: null,
    moves: 0,
    nextMoveAt: now + COOP.firstMoveMs,
    lastScanAt: -Infinity,
    lastNow: now,
    phaseStartAt: null,
    pathLength: null,
    bestPath: null,
    progressAt: now,
    lastDecision: null,
    stats: null,
    skill: 0,
    version: 0,
  };

  function bump() {
    world.version += 1;
  }

  // Pressão da IA agora: a habilidade da dupla mais um bônus se esta fase está
  // indo rápido e com sanidade alta. Zero quando a dupla está sofrendo.
  function pressure(at = world.lastNow) {
    if (stuckSeconds(at) > 45 || world.sanity < 35) return 0;
    const seconds = phaseSeconds(at);
    const fast = seconds > 20 && seconds < targetSeconds() * 0.6 && world.sanity > 70 ? 0.3 : 0;
    return Math.max(0, Math.min(COOP.skillMax, world.skill + fast));
  }

  function gap() {
    const phase = Math.max(1, world.floor);
    const min = Math.max(9000, COOP.moveMinGapMs - COOP.moveGapStepMs * (phase - 1));
    return (min + random() * COOP.moveGapSpreadMs) * (1 - 0.3 * Math.min(1, pressure()));
  }

  // Aviso para o operador: encurta com a pressão (menos tempo para reagir).
  function warnMs(base, at) {
    return Math.round(base * (1 - 0.35 * Math.min(1, pressure(at))));
  }

  // Habilidade da dupla, atualizada ao fim de cada fase.
  function rateFloor(at) {
    if (world.kind !== 'phase') return;
    const seconds = phaseSeconds(at);
    const target = targetSeconds();
    if (seconds > 0 && seconds < target * 0.8 && world.sanity > 50) world.skill += COOP.skillUp;
    else if (seconds > target * 1.5 || world.sanity < 30) world.skill -= COOP.skillDown;
    world.skill = Math.max(0, Math.min(COOP.skillMax, world.skill));
  }

  function targetSeconds() {
    return COOP.targetBaseSeconds + COOP.targetPerPhaseSeconds * Math.max(1, world.floor);
  }

  function freshStats() {
    return { moves: 0, collapses: { wall: 0, passage: 0 }, cages: 0, scans: 0, dodged: 0, rewards: 0 };
  }

  function loadFloor(nextFloor, bits, at) {
    const kind = phaseKind(nextFloor);
    const map = kind === 'phase' ? generateQuantumMap(bits) : generateLobbyMap();
    world.floor = nextFloor;
    world.kind = kind;
    world.bitstring = map.bitstring;
    // No lobby o 'F' (móveis) e a parede de treino contam como parede para a IA.
    world.maze = map.maze.map((row) => [...row]);
    world.size = world.maze.length;
    world.superposed = new Map();
    world.regions = listRegions(world.size).map((region) => ({ ...region, label: regionLabel(region) }));
    world.doorCandidates = kind === 'phase' ? (map.doorCandidates || []) : [map.stairs];
    world.itemCells = kind === 'phase'
      ? pickFloorCells(map.maze, map.bitstring, 3, [{ x: 1, z: 1 }, { x: 2, z: 1 }, { x: 1, z: 2 }, map.stairs]).slice(1)
      : [];
    world.door = kind === 'phase' ? Math.floor(random() * Math.max(1, world.doorCandidates.length)) : 0;
    world.measured = true;
    world.pending = [];
    world.aiWalls = [];
    world.cage = null;
    world.moves = 0;
    world.nextMoveAt = at + COOP.firstMoveMs;
    world.lastScanAt = -Infinity;
    world.phaseStartAt = null;
    world.pathLength = null;
    world.bestPath = null;
    world.progressAt = at;
    world.lastDecision = null;
    world.stats = freshStats();
    bump();
  }

  function doorCell() {
    return world.doorCandidates[world.door];
  }

  function explorerCell() {
    if (!world.explorer) return null;
    return { x: Math.round(world.explorer.x), z: Math.round(world.explorer.z) };
  }

  function nearExplorer(cells, radius = 1) {
    const here = explorerCell();
    if (!here) return false;
    return cells.some((cell) => Math.max(Math.abs(cell.x - here.x), Math.abs(cell.z - here.z)) <= radius);
  }

  function protectedCells() {
    const cells = [];
    const door = doorCell();
    if (door) cells.push(door);
    world.itemCells.forEach((cell) => cell && cells.push(cell));
    const here = explorerCell();
    if (here) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (let dx = -1; dx <= 1; dx += 1) cells.push({ x: here.x + dx, z: here.z + dz });
      }
    }
    return cells;
  }

  function labelAt(cell) {
    return nearestRegion(world.regions, cell.x, cell.z)?.label || '?';
  }

  function pathNow() {
    const here = explorerCell();
    const door = doorCell();
    if (!here || !door) return null;
    return shortestPath(world.maze, here, door)?.length ?? null;
  }

  function stuckSeconds(at) {
    return (at - world.progressAt) / 1000;
  }

  function phaseSeconds(at) {
    return world.phaseStartAt == null ? 0 : (at - world.phaseStartAt) / 1000;
  }

  function currentState(at) {
    return rlState({
      phase: world.floor,
      pathLength: world.pathLength,
      phaseSeconds: phaseSeconds(at),
      targetSeconds: targetSeconds(),
      stuckSeconds: stuckSeconds(at),
    });
  }

  // Jaula 3x3 em volta do explorador: o anel a 2 células vira parede.
  function buildCage(center) {
    const door = doorCell();
    const cells = [];
    for (let dz = -2; dz <= 2; dz += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const x = center.x + dx;
        const z = center.z + dz;
        if (x <= 0 || z <= 0 || x >= world.size - 1 || z >= world.size - 1) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dz)) === 2;
        if (ring && door && door.x === x && door.z === z) continue;
        const value = ring ? '#' : '.';
        cells.push({ x, z, prev: world.maze[z][x], value });
        world.maze[z][x] = value;
      }
    }
    bump();
    return cells;
  }

  function restore(cells) {
    cells.forEach(({ x, z, prev, value }) => {
      if (world.maze[z][x] === value) world.maze[z][x] = prev;
    });
    bump();
  }

  function releaseCage() {
    if (!world.cage) return false;
    restore(world.cage.cells);
    world.cage = null;
    world.nextMoveAt = Math.max(world.nextMoveAt, world.lastNow + gap());
    return true;
  }

  // Jogadas possíveis agora (índices de RL_ACTIONS) e o plano de cada uma.
  function options(at) {
    const here = explorerCell();
    const door = doorCell();
    const plans = new Map();
    const allowed = [0];
    if (!here || !door) return { allowed, plans };
    // Misericórdia: travado há muito tempo ou sanidade baixa, a IA só espera.
    if (stuckSeconds(at) > 60 || world.sanity < 25) return { allowed, plans };
    const push = pressure(at);
    const maxWalls = Math.min(3, world.floor) + (push >= 1 ? 1 : 0);
    RL_ACTIONS.forEach((action, index) => {
      if (!action.band) return;
      if (world.aiWalls.length >= maxWalls) return;
      const found = planBlock(world.maze, here, door, { protectedCells: protectedCells(), band: action.band, all: true });
      if (!found.length) return;
      // Com pressão, prevê a rota: prefere cortar onde o explorador está olhando.
      if (push > 0.3) aheadFirst(found, here);
      if (action.split) {
        const second = found.find((option) => option.step !== found[0].step &&
          !option.cells.some((c) => found[0].cells.some((d) => d.x === c.x && d.z === c.z)) &&
          stillOpen(world.maze, [...found[0].cells, ...option.cells], here, door));
        if (!second) return;
        plans.set(index, [found[0], second]);
      } else {
        plans.set(index, [found[0]]);
      }
      allowed.push(index);
    });
    const cageIndex = RL_ACTIONS.findIndex((action) => action.id === 'cage');
    const cageFloor = push >= 1 ? 1 : 2;
    const cageLimit = world.floor + (push >= 1 ? 1 : 0);
    if (world.floor >= cageFloor && world.sanity > 40 && world.stats.cages < cageLimit) allowed.push(cageIndex);
    return { allowed, plans };
  }

  // Reordena os cortes: primeiro os que ficam à frente do olhar do explorador.
  function aheadFirst(found, here) {
    const dx = world.explorer?.dirX || 0;
    const dz = world.explorer?.dirZ || 0;
    const length = Math.hypot(dx, dz);
    if (length < 0.1) return;
    const score = (option) => {
      const cell = option.cells[0];
      const vx = cell.x - here.x;
      const vz = cell.z - here.z;
      const ahead = (vx * dx + vz * dz) / (length * Math.max(1, Math.hypot(vx, vz)));
      return (option.detour - option.width) + ahead * 3;
    };
    found.sort((a, b) => score(b) - score(a));
  }

  // Próxima jogada: a IA aprende com a anterior e escolhe outra.
  function planMove(at, events) {
    const here = explorerCell();
    if (!here || !doorCell()) return;
    const state = currentState(at);
    const last = world.lastDecision;
    if (last) {
      const reward = rlReward({
        pathBefore: last.pathBefore,
        pathAfter: world.pathLength,
        collapsedOnPath: last.collapsedOnPath,
        caged: last.caged,
        stuckSeconds: stuckSeconds(at),
        sanity: world.sanity,
        phaseSeconds: phaseSeconds(at),
        targetSeconds: targetSeconds(),
      });
      const value = agent.learn(last.state, last.action, reward, state);
      world.stats.rewards += reward;
      events.push({ type: 'learned', action: RL_ACTIONS[last.action].id, state: last.state, reward, value });
    }
    const { allowed, plans } = options(at);
    const action = agent.choose(state, allowed);
    const def = RL_ACTIONS[action];
    world.lastDecision = { state, action, pathBefore: world.pathLength, collapsedOnPath: false, caged: false };
    world.moves += 1;
    world.stats.moves += 1;
    events.push({ type: 'decision', action: def.id, state, allowed: allowed.map((i) => RL_ACTIONS[i].id) });
    if (def.id === 'wait') {
      world.nextMoveAt = at + gap() / 2;
      return;
    }
    const boost = 0.04 * pressure(at);
    const p = Math.min(0.95, def.p + boost);
    if (def.id === 'cage') {
      const ms = warnMs(COOP.cageWarnMs, at);
      world.pending.push({ kind: 'cage', action: def.id, p, label: labelAt(here), at: at + ms, since: at, options: [], cells: [] });
      events.push({ type: 'warn', kind: 'cage', label: labelAt(here), ms, p });
      bump();
      return;
    }
    const chosen = plans.get(action);
    const share = def.split ? p / chosen.length : p;
    const opts = chosen.map((plan) => ({ cells: plan.cells, p: share, label: labelAt(plan.cells[0]), detour: plan.detour }));
    const label = opts.map((o) => o.label).join(' ou ');
    const ms = warnMs(COOP.blockWarnMs, at);
    world.pending.push({
      kind: 'block', action: def.id, label, options: opts, cells: opts.flatMap((o) => o.cells), at: at + ms, since: at,
    });
    events.push({ type: 'warn', kind: 'block', label, ms, split: Boolean(def.split), p });
    bump();
  }

  // Colapso (regra de Born): a superposição vira parede num dos lugares ou passagem.
  function resolve(item, at, events) {
    const roll = random();
    if (item.kind === 'cage') {
      if (roll >= item.p) {
        world.stats.collapses.passage += 1;
        events.push({ type: 'collapsed', kind: 'cage', outcome: 'passage', label: item.label, p: item.p, roll });
        bump();
        return;
      }
      const center = explorerCell();
      world.cage = { cells: buildCage(center), center, since: at, outsideSince: null };
      world.stats.cages += 1;
      world.stats.collapses.wall += 1;
      if (world.lastDecision) world.lastDecision.caged = true;
      events.push({ type: 'collapsed', kind: 'cage', outcome: 'wall', label: labelAt(center), p: item.p, roll });
      events.push({ type: 'trapped', label: labelAt(center) });
      return;
    }
    let acc = 0;
    const picked = item.options.find((option) => {
      acc += option.p;
      return roll < acc;
    });
    if (!picked) {
      world.stats.collapses.passage += 1;
      events.push({ type: 'collapsed', kind: 'block', outcome: 'passage', label: item.label, p: acc, roll });
      bump();
      return;
    }
    // Não fecha em cima do explorador e nunca tranca o caminho até a porta.
    const cells = picked.cells.filter((cell) => world.maze[cell.z][cell.x] === '.');
    const here = explorerCell();
    if (!cells.length || nearExplorer(cells, 0) || (here && !stillOpen(world.maze, cells, here, doorCell()))) {
      world.stats.dodged += 1;
      events.push({ type: 'dodged', label: picked.label });
      bump();
      return;
    }
    const before = pathNow();
    const placed = cells.map(({ x, z }) => ({ x, z, prev: '.', value: '#' }));
    placed.forEach(({ x, z }) => { world.maze[z][x] = '#'; });
    world.aiWalls.push({ cells: placed, until: at + COOP.wallLifeMs, label: picked.label });
    world.stats.collapses.wall += 1;
    const after = pathNow();
    if (world.lastDecision && after != null && before != null && after > before) world.lastDecision.collapsedOnPath = true;
    bump();
    events.push({ type: 'collapsed', kind: 'block', outcome: 'wall', label: picked.label, p: picked.p, roll, of: item.options.length });
    events.push({ type: 'blocked', label: picked.label, cells: placed.length });
  }

  loadFloor(floor, phaseKind(floor) === 'phase' ? (drawBits(floor) || '010110101100') : '000000000000', now);

  const api = {
    get state() {
      return world;
    },

    get agent() {
      return agent;
    },

    setExplorer(explorer, ghost = null, extra = {}) {
      world.explorer = explorer;
      world.ghost = ghost;
      if (Number.isFinite(extra.sanity)) world.sanity = extra.sanity;
    },

    // O explorador entrou (ou voltou) na fase: a IA espera um pouco antes de agir.
    startClock(at) {
      world.pending = [];
      if (world.phaseStartAt == null) world.phaseStartAt = at;
      world.progressAt = at;
      if (!world.cage) world.nextMoveAt = at + COOP.firstMoveMs;
    },

    phaseSeconds(at) {
      return phaseSeconds(at);
    },

    pressure(at) {
      return pressure(at);
    },

    update(at) {
      world.lastNow = at;
      const events = [];
      if (!world.explorer || world.kind !== 'phase') return events;

      // Progresso: o caminho até a porta encurtou?
      world.pathLength = pathNow();
      if (world.pathLength != null && (world.bestPath == null || world.pathLength < world.bestPath)) {
        world.bestPath = world.pathLength;
        world.progressAt = at;
      }

      world.pending.filter((item) => item.at <= at).forEach((item) => {
        world.pending = world.pending.filter((other) => other !== item);
        resolve(item, at, events);
        world.nextMoveAt = at + gap();
      });

      // Paredes antigas da IA se desfazem (se o explorador não estiver nelas).
      world.aiWalls = world.aiWalls.filter((wall) => {
        if (wall.until > at || nearExplorer(wall.cells, 0)) return true;
        restore(wall.cells);
        events.push({ type: 'expired', label: wall.label });
        return false;
      });

      if (world.cage) {
        const here = explorerCell();
        const out = Math.max(Math.abs(here.x - world.cage.center.x), Math.abs(here.z - world.cage.center.z)) >= 2;
        if (at - world.cage.since >= COOP.cageLifeMs) {
          releaseCage();
          events.push({ type: 'released', reason: 'timeout' });
        } else if (!out) {
          world.cage.outsideSince = null;
        } else if (world.cage.outsideSince == null) {
          world.cage.outsideSince = at;
        } else if (at - world.cage.outsideSince >= COOP.escapeReleaseMs) {
          releaseCage();
          events.push({ type: 'released', reason: 'escaped' });
        }
      }

      if (!world.cage && !world.pending.length && at >= world.nextMoveAt) planMove(at, events);
      return events;
    },

    scanCooldown(at) {
      return Math.max(0, COOP.scanCooldownMs - (at - world.lastScanAt));
    },

    // VARREDURA do operador: mede antes da hora (tudo colapsa em passagem) e
    // desfaz a jaula.
    scan(at) {
      const events = [];
      if (!world.explorer || world.kind !== 'phase' || api.scanCooldown(at) > 0) return { ok: false, events };
      world.lastScanAt = at;
      world.lastNow = at;
      world.stats.scans += 1;
      world.pending.forEach((item) => events.push({ type: 'cancelled', kind: item.kind, label: item.label }));
      if (world.pending.length) bump();
      world.pending = [];
      if (releaseCage()) events.push({ type: 'released', reason: 'scan' });
      world.nextMoveAt = Math.max(world.nextMoveAt, at + gap());
      // IA esperta: a varredura vai ficar recarregando, então ela ataca logo.
      if (pressure(at) >= 0.5) {
        world.nextMoveAt = at + COOP.counterAfterScanMs + random() * 2000;
        events.push({ type: 'counter' });
      }
      events.push({ type: 'scanned' });
      return { ok: true, events };
    },

    nextFloor(at) {
      const door = doorCell();
      if (world.kind === 'arrival' || !door || !world.explorer) return false;
      if (Math.hypot(world.explorer.x - door.x, world.explorer.z - door.z) > COOP.stairsRadius) return false;
      rateFloor(at);
      const next = world.floor + 1;
      loadFloor(next, phaseKind(next) === 'phase' ? (drawBits(next) || '010110101100') : '000000000000', at);
      world.explorer = null;
      return true;
    },

    // Sanidade zerada: volta ao começo da fase atual (mesmo labirinto).
    restart(at) {
      world.skill = Math.max(0, world.skill - COOP.skillDown);
      const bits = world.bitstring;
      loadFloor(world.floor, bits, at);
      world.explorer = null;
    },

    // O labirinto inteiro (23 x 23 caracteres) vai a cada mudança. `quantum`:
    // células em superposição (o explorador as vê tremeluzindo).
    snapshot() {
      return {
        floor: world.floor,
        kind: world.kind,
        phases: COOP.phases,
        bits: world.bitstring,
        maze: world.maze.map((row) => row.join('')),
        superposed: [],
        regionBits: '',
        door: world.door,
        doorBits: null,
        caged: Boolean(world.cage),
        quantum: world.pending.flatMap((item) => item.options.flatMap((option) => option.cells.map((c) => ({ x: c.x, z: c.z, p: option.p })))),
        version: world.version,
      };
    },
  };
  return api;
}
