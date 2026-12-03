import test from 'node:test';
import assert from 'node:assert/strict';
import { COOP, createCoopWorld, nearestRegion, phaseKind, planBlock, regionLabel, shortestPath } from '../src/js/coop/coop-world.js';
import { RL_ACTIONS, createAgent, rlReward, rlState, seededRandom } from '../src/js/coop/coop-rl.js';
import { isFullyConnected } from '../src/js/decoherence.js';

const BITS = ['010110101100', '111000111000', '000111000111', '101010101010', '110011001100'];

// Agente de teste: sempre escolhe a jogada pedida, se ela for possível agora.
function forcing(wanted) {
  const calls = [];
  return {
    calls,
    choose(state, allowed) {
      calls.push(allowed.map((i) => RL_ACTIONS[i].id));
      const index = allowed.find((i) => RL_ACTIONS[i].id === wanted);
      return index ?? 0;
    },
    learn() { return 0; },
    value() { return 0; },
    table() { return {}; },
  };
}

function makeWorld({ floor = 1, seed = 0, roll = 0.5, agent = forcing('cut-mid') } = {}) {
  return createCoopWorld({ drawBits: () => BITS[seed % BITS.length], random: () => roll, now: 0, floor, agent });
}

function door(world) {
  return world.state.doorCandidates[world.state.door];
}

// Uma célula livre longe da porta, para a IA ter caminho para cortar.
function farCell(world) {
  const target = door(world);
  let best = null;
  world.state.maze.forEach((row, z) => row.forEach((cell, x) => {
    if (cell !== '.') return;
    const path = shortestPath(world.state.maze, { x, z }, target);
    if (path && (!best || path.length > best.length)) best = { x, z, length: path.length };
  }));
  return best;
}

function enter(world, at = 0) {
  world.setExplorer({ ...farCell(world), dirX: 1, dirZ: 0 }, null, { sanity: 100 });
  world.startClock(at);
}

test('a partida começa no lobby do explorador, passa por 5 fases e termina na sala do operador', () => {
  const world = makeWorld({ floor: 0 });
  assert.equal(world.state.kind, 'lobby');
  assert.equal(phaseKind(0), 'lobby');
  assert.equal(phaseKind(3), 'phase');
  assert.equal(phaseKind(COOP.phases + 1), 'arrival');
  world.setExplorer({ x: 1, z: 1, dirX: 1, dirZ: 0 });
  assert.deepEqual(world.update(COOP.firstMoveMs * 3), [], 'no lobby a IA não joga');
  assert.equal(world.nextFloor(10), false, 'longe da porta não passa');
  for (let floor = 0; floor <= COOP.phases; floor += 1) {
    const d = door(world);
    world.setExplorer({ x: d.x, z: d.z, dirX: 0, dirZ: 1 });
    assert.equal(world.nextFloor(100 + floor), true, `passa da fase ${floor}`);
    assert.equal(world.state.floor, floor + 1);
  }
  assert.equal(world.state.kind, 'arrival');
  world.setExplorer({ ...door(world), dirX: 0, dirZ: 1 });
  assert.equal(world.nextFloor(999), false, 'a sala do operador é o fim');
});

test('as regiões recebem rótulos de A1 a C4', () => {
  const world = makeWorld();
  assert.deepEqual(world.state.regions.map((r) => r.label), ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3', 'A4', 'B4', 'C4']);
  assert.equal(regionLabel({ col: 2, row: 3 }), 'C4');
  assert.equal(nearestRegion(world.state.regions, 1, 1).label, 'A1');
});

test('o corte da IA fica no caminho até a porta e sempre deixa um desvio', () => {
  for (let seed = 0; seed < BITS.length; seed += 1) {
    const world = makeWorld({ seed });
    const from = farCell(world);
    const plan = planBlock(world.state.maze, from, door(world));
    assert.ok(plan, `seed ${seed}: deveria achar um corte`);
    const path = shortestPath(world.state.maze, from, door(world));
    assert.ok(path.some((c) => c.x === plan.cells[0].x && c.z === plan.cells[0].z));
    const blocked = world.state.maze.map((row) => [...row]);
    plan.cells.forEach((c) => { blocked[c.z][c.x] = '#'; });
    assert.ok(shortestPath(blocked, from, door(world)), 'ainda existe caminho');
  }
});

test('a jogada fica em superposição (o explorador vê) e colapsa em parede pela regra de Born', () => {
  const world = makeWorld({ roll: 0.5 });
  enter(world);
  const events = world.update(COOP.firstMoveMs);
  assert.ok(events.some((e) => e.type === 'decision' && e.action === 'cut-mid'), JSON.stringify(events));
  assert.equal(events.find((e) => e.type === 'warn')?.kind, 'block');
  assert.ok(world.snapshot().quantum.length > 0, 'células em superposição vão para o explorador');
  const cells = world.state.pending[0].options[0].cells;
  const after = world.update(COOP.firstMoveMs + COOP.blockWarnMs);
  assert.ok(after.some((e) => e.type === 'collapsed' && e.outcome === 'wall'), JSON.stringify(after));
  cells.forEach((c) => assert.equal(world.state.maze[c.z][c.x], '#'));
  assert.ok(shortestPath(world.state.maze, farCell(world), door(world)), 'a porta continua alcançável');
  assert.equal(world.snapshot().quantum.length, 0);
  const later = world.update(COOP.firstMoveMs + COOP.blockWarnMs + COOP.wallLifeMs + 10);
  assert.ok(later.some((e) => e.type === 'expired'));
});

test('com azar no sorteio a superposição colapsa em passagem', () => {
  const world = makeWorld({ roll: 0.99 });
  enter(world);
  world.update(COOP.firstMoveMs);
  const cells = world.state.pending[0].cells;
  const after = world.update(COOP.firstMoveMs + COOP.blockWarnMs);
  assert.ok(after.some((e) => e.type === 'collapsed' && e.outcome === 'passage'));
  cells.forEach((c) => assert.equal(world.state.maze[c.z][c.x], '.'));
});

test('corte dividido: superposição entre dois lugares, o colapso escolhe um', () => {
  const world = makeWorld({ roll: 0.2, agent: forcing('split-far') });
  enter(world);
  world.update(COOP.firstMoveMs);
  const pending = world.state.pending[0];
  if (!pending || pending.options.length < 2) return; // labirinto sem dois cortes possíveis
  const [a, b] = pending.options;
  world.update(COOP.firstMoveMs + COOP.blockWarnMs);
  assert.ok(a.cells.every((c) => world.state.maze[c.z][c.x] === '#'), 'roll baixo pega a primeira opção');
  assert.ok(b.cells.every((c) => world.state.maze[c.z][c.x] === '.'), 'a outra vira passagem');
});

test('a jaula (a partir da fase 2) isola o explorador e some sozinha; a varredura também desfaz', () => {
  const world = makeWorld({ floor: 2, roll: 0.3, agent: forcing('cage') });
  enter(world);
  world.update(COOP.firstMoveMs);
  assert.equal(world.state.pending[0]?.kind, 'cage');
  const at = COOP.firstMoveMs + COOP.cageWarnMs;
  const events = world.update(at);
  assert.ok(events.some((e) => e.type === 'trapped'), JSON.stringify(events));
  assert.ok(!isFullyConnected(world.state.maze));
  const freed = world.update(at + COOP.cageLifeMs + 1);
  assert.ok(freed.some((e) => e.type === 'released' && e.reason === 'timeout'));
  assert.equal(world.state.cage, null);

  const second = makeWorld({ floor: 2, roll: 0.3, agent: forcing('cage') });
  enter(second);
  second.update(COOP.firstMoveMs);
  second.update(at);
  const scan = second.scan(at + 100);
  assert.ok(scan.ok && scan.events.some((e) => e.type === 'released' && e.reason === 'scan'));
  assert.equal(second.scan(at + 200).ok, false, 'a varredura recarrega');
});

test('na fase 1 não há jaula, e travado ou sem sanidade a IA só espera', () => {
  const agent = forcing('cage');
  const world = makeWorld({ floor: 1, agent });
  enter(world);
  world.update(COOP.firstMoveMs);
  assert.ok(!agent.calls[0].includes('cage'));

  const stuckAgent = forcing('cut-near');
  const stuck = makeWorld({ floor: 3, agent: stuckAgent });
  enter(stuck);
  stuck.update(10);
  stuck.setExplorer(stuck.state.explorer, null, { sanity: 20 });
  stuck.update(COOP.firstMoveMs);
  assert.deepEqual(stuckAgent.calls.at(-1), ['wait']);
});

test('sanidade zerada volta ao começo da mesma fase (mesmo labirinto)', () => {
  const world = makeWorld({ floor: 3 });
  const bits = world.state.bitstring;
  world.restart(500);
  assert.equal(world.state.floor, 3);
  assert.equal(world.state.bitstring, bits);
  assert.equal(world.state.explorer, null);
});

test('aprendizado por reforço: semente reprodutível, estado discreto e Q-learning', () => {
  const a = seededRandom(42);
  const b = seededRandom(42);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  const state = rlState({ phase: 2, pathLength: 12, phaseSeconds: 30, targetSeconds: 150, stuckSeconds: 0 });
  assert.equal(state, '2|1|0|0');
  const agent = createAgent({ random: () => 0.99, epsilon: 0 });
  const before = agent.value(state, 1);
  agent.learn(state, 1, 2, state);
  assert.ok(agent.value(state, 1) > before);
  assert.equal(agent.choose(state, [0, 1, 2]), 1, 'escolhe a jogada que deu mais recompensa');
  assert.ok(rlReward({ pathBefore: 10, pathAfter: 16 }) > 0, 'alongar o caminho é bom para a IA');
  assert.ok(rlReward({ pathBefore: 10, pathAfter: 10, stuckSeconds: 50, sanity: 20 }) < 0, 'travar o explorador custa caro');
});

test('a IA aprende durante a fase (recompensa entre decisões)', () => {
  const world = createCoopWorld({ drawBits: () => BITS[0], random: seededRandom(7), now: 0, floor: 2, agent: createAgent({ random: seededRandom(8) }) });
  enter(world);
  let t = 0;
  let learned = 0;
  for (let step = 0; step < 400; step += 1) {
    t += 500;
    learned += world.update(t).filter((e) => e.type === 'learned').length;
  }
  assert.ok(learned > 0);
  assert.ok(Object.keys(world.agent.table()).length > 0);
});

test('IA adaptativa: dupla indo bem aumenta a pressão (aviso mais curto e contra-ataque após a varredura)', async () => {
  const { createCoopWorld, COOP } = await import('../src/js/coop/coop-world.js');
  const world = createCoopWorld({ floor: 1, random: () => 0.5 });
  assert.equal(world.pressure(0), 0, 'começa sem pressão');
  world.state.skill = 1.2;
  world.setExplorer({ x: 1, z: 1, dirX: 1, dirZ: 0 }, null, { sanity: 90 });
  world.startClock(0);
  assert.ok(world.pressure(1000) >= 1);
  const scan = world.scan(COOP.firstMoveMs);
  assert.ok(scan.ok);
  assert.ok(scan.events.some((event) => event.type === 'counter'), 'a IA contra-ataca enquanto a varredura recarrega');
  assert.ok(world.state.nextMoveAt - COOP.firstMoveMs <= COOP.counterAfterScanMs + 2000);
  world.setExplorer({ x: 1, z: 1 }, null, { sanity: 20 });
  assert.equal(world.pressure(2000), 0, 'com a sanidade baixa a IA alivia');
});
