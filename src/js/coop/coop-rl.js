// Aprendizado por reforço da IA do modo duo (Q-learning tabular).
//
// A cada decisão a IA olha um estado resumido do explorador (fase, quão longe
// está da porta, se a fase já passou do tempo esperado, se ele está travado) e
// escolhe uma jogada. Na decisão seguinte recebe a recompensa da jogada
// anterior: ganha quando força o explorador a desviar (o caminho até a porta
// fica mais longo) e quando o colapso fecha o caminho; perde quando o explorador
// fica travado, a sanidade cai demais ou a fase passa muito do tempo. Assim ela
// aprende a ser invasiva sem deixar o jogo impossível.
//
// Nada aqui toca no DOM: roda no operador e nos testes (node --test).

// Jogadas possíveis. `band`: em quantos passos à frente do explorador a IA
// corta; `split`: o corte fica em superposição entre DOIS lugares e o colapso
// escolhe um; `p`: chance de o colapso dar parede (o resto é passagem).
// `prior`: valor inicial na tabela, para a IA começar invasiva (e não parada
// esperando) antes de ter aprendido qualquer coisa.
export const RL_ACTIONS = [
  { id: 'wait', prior: 0 },
  { id: 'cut-near', band: [3, 5], p: 0.85, prior: 0.2 },
  { id: 'cut-mid', band: [5, 7], p: 0.8, prior: 0.3 },
  { id: 'cut-far', band: [7, 10], p: 0.75, prior: 0.25 },
  { id: 'split-near', band: [3, 6], p: 0.9, split: true, prior: 0.2 },
  { id: 'split-far', band: [6, 10], p: 0.9, split: true, prior: 0.25 },
  { id: 'cage', p: 0.7, prior: 0.15 },
];

// Gerador pseudoaleatório com semente (mulberry32): mesma semente, mesma partida.
export function seededRandom(seed = 1) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bucket(value, limits) {
  const index = limits.findIndex((limit) => value < limit);
  return index === -1 ? limits.length : index;
}

// Estado discreto: fase | distância até a porta | pressão de tempo | travado.
export function rlState({ phase, pathLength, phaseSeconds, targetSeconds, stuckSeconds }) {
  const distance = bucket(pathLength ?? 99, [8, 16, 28]);
  const pressure = bucket(phaseSeconds / Math.max(1, targetSeconds), [0.5, 1, 1.5]);
  const stuck = stuckSeconds > 30 ? 1 : 0;
  return `${phase}|${distance}|${pressure}|${stuck}`;
}

export function createAgent({
  random = Math.random,
  alpha = 0.3,
  gamma = 0.8,
  epsilon = 0.2,
  table = {},
} = {}) {
  const q = { ...table };
  const values = (state) => {
    if (!q[state]) q[state] = RL_ACTIONS.map((action) => action.prior);
    return q[state];
  };

  return {
    // `allowed`: índices das jogadas possíveis agora (o resto fica de fora).
    choose(state, allowed = RL_ACTIONS.map((_, index) => index)) {
      const row = values(state);
      if (random() < epsilon) return allowed[Math.floor(random() * allowed.length)];
      let best = allowed[0];
      allowed.forEach((index) => { if (row[index] > row[best]) best = index; });
      return best;
    },
    learn(state, action, reward, nextState) {
      const row = values(state);
      const next = Math.max(...values(nextState));
      row[action] += alpha * (reward + gamma * next - row[action]);
      return row[action];
    },
    value(state, action) {
      return values(state)[action];
    },
    table() {
      return JSON.parse(JSON.stringify(q));
    },
  };
}

// Recompensa da última jogada (ver o comentário do topo).
export function rlReward({
  pathBefore,
  pathAfter,
  collapsedOnPath = false,
  caged = false,
  stuckSeconds = 0,
  sanity = 100,
  phaseSeconds = 0,
  targetSeconds = 120,
}) {
  let reward = 0;
  if (Number.isFinite(pathBefore) && Number.isFinite(pathAfter)) reward += 0.15 * (pathAfter - pathBefore);
  if (collapsedOnPath) reward += 1;
  if (caged) reward += 1.5;
  // Jogável: travar o explorador, derrubar a sanidade ou arrastar a fase custa caro.
  if (stuckSeconds > 40) reward -= 2;
  if (sanity < 35) reward -= 1.5;
  if (phaseSeconds > targetSeconds * 1.5) reward -= 1;
  return Math.max(-4, Math.min(4, reward));
}
