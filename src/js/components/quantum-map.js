import { buildFloorQuads, buildLightPanels, buildPoolCoping, buildSlabs, buildWallGeometry } from './level-geometry.js?v=20261201-poolmap1';
import { mapTheme, planPools, waterShade } from '../map-themes.js?v=20261201-poolmap1';
import { buildLobby } from './lobby/lobby-builder.js?v=20261203-txt3';

const LOBBY_RESPAWN_MS = 10000;

AFRAME.registerComponent('quantum-map', {
  schema: {
    bitstring: { type: 'string', default: '010110101100' },
    stairsVisible: { type: 'boolean', default: false },
    // Posição medida da porta (índice em doorCandidates); -1 = ainda indefinida.
    door: { type: 'number', default: -1 },
    floor: { type: 'number', default: 1 },
    // Visual do andar (js/map-themes.js): backrooms ou poolrooms. O labirinto é o mesmo.
    theme: { type: 'string', default: 'backrooms' },
  },

  init() {
    this.theme = mapTheme(this.data.theme);
    this.materials = this.createMaterials(this.theme);
    this.consumed = new Set();
    this.respawnTimers = new Map();
    this.onItemConsumed = ({ detail }) => {
      this.consumed.add(detail.id);
      this.scheduleLobbyRespawn(detail.id);
      this.reportItems();
    };
    this.el.sceneEl.addEventListener('qps-collected', this.onItemConsumed);
    this.el.sceneEl.addEventListener('almond-water-drunk', this.onItemConsumed);
    this.el.sceneEl.addEventListener('repellent-collected', this.onItemConsumed);
    this.onGeneratorReady = () => this.renderMap();
    window.addEventListener('quantum-generator-ready', this.onGeneratorReady);
    this.renderMap();
  },

  remove() {
    this.clearStaticMeshes();
    this.disposeMaterials();
    window.removeEventListener('quantum-generator-ready', this.onGeneratorReady);
    this.el.sceneEl.removeEventListener('qps-collected', this.onItemConsumed);
    this.el.sceneEl.removeEventListener('almond-water-drunk', this.onItemConsumed);
    this.el.sceneEl.removeEventListener('repellent-collected', this.onItemConsumed);
    this.clearRespawnTimers();
  },

  clearRespawnTimers() {
    this.respawnTimers.forEach((timer) => window.clearTimeout(timer));
    this.respawnTimers.clear();
  },

  // No lobby, os itens de treino voltam LOBBY_RESPAWN_MS depois de usados.
  scheduleLobbyRespawn(id) {
    const def = this.lobbyItems?.find((item) => item.id === id);
    if (this.data.floor !== 0 || !def || def.persistent || this.respawnTimers.has(id)) return;

    this.respawnTimers.set(id, window.setTimeout(() => {
      this.respawnTimers.delete(id);
      this.consumed.delete(id);
      if (this.data.floor !== 0 || this.el.querySelector(`[data-item-id="${id}"]:not([data-consumed])`)) return;
      this.spawnLobbyItem(def);
    }, LOBBY_RESPAWN_MS));
  },

  disposeMaterials() {
    Object.values(this.materials || {}).forEach((material) => {
      material.map?.dispose();
      material.normalMap?.dispose();
      material.dispose();
    });
  },

  update(oldData) {
    if (oldData.floor !== undefined && oldData.floor !== this.data.floor) {
      this.consumed.clear();
      this.clearRespawnTimers();
    }

    const themeChanged = oldData.theme !== undefined && oldData.theme !== this.data.theme;
    if (themeChanged) {
      this.clearStaticMeshes();
      this.disposeMaterials();
      this.theme = mapTheme(this.data.theme);
      this.materials = this.createMaterials(this.theme);
    }

    const sameMap = !themeChanged && oldData.floor === this.data.floor && oldData.bitstring === this.data.bitstring;
    const doorChanged = oldData.stairsVisible !== this.data.stairsVisible || oldData.door !== this.data.door;
    if (sameMap && doorChanged && this.mapInfo) {
      // Medir com o QPS colapsa a porta numa das posições possíveis: o
      // labirinto (inclusive os trechos que já se reorganizaram) continua igual.
      this.mapInfo.stairs = this.doorCell(this.mapInfo.doorCandidates, this.mapInfo.stairs);
      this.el.querySelector('#stairs')?.remove();
      this.rebuildWalls();
      if (this.data.stairsVisible && !this.el.querySelector('#stairs')) {
        this.addStairs(this.mapInfo.stairs, this.mapInfo.origin, this.mapInfo.cellSize);
      }
      return;
    }
    if (!sameMap || doorChanged) {
      this.renderMap();
    }
  },

  doorCell(candidates, fallback) {
    const cell = candidates?.[this.data.door];
    return cell ? { ...cell, visible: this.data.stairsVisible } : fallback;
  },

  renderMap() {
    const physics = window.quantumPhysics;
    if (typeof window.generateQuantumMap !== 'function' || !physics) return;

    this.el.replaceChildren();
    this.clearStaticMeshes();
    // Andar 0 = lobby de treinamento (sala fixa); os outros vêm do bitstring.
    const lobby = this.data.floor === 0 && typeof window.generateLobbyMap === 'function';
    // Duo: o lobby do operador tem a porta do corredor no lugar da sala de treino.
    // O corredor do operador: no lobby dele e, quando o explorador chega à sala
    // do operador, no lobby do explorador também (os dois ficam na mesma sala).
    const coop = window.quantumCoop;
    const corridor = Boolean(coop?.active && (coop.role === 'operator' || (coop.role === 'explorer' && (coop.floor?.kind === 'arrival' || coop.kind === 'arrival'))));
    const map = lobby ? window.generateLobbyMap(undefined, { corridor }) : window.generateQuantumMap(this.data.bitstring);
    const cellSize = physics.CELL_SIZE;
    const size = map.maze.length;
    const height = physics.WALL_HEIGHT;
    const origin = -((cellSize * size) / 2) + cellSize / 2;
    const superposed = lobby
      ? (map.superposed ?? window.LOBBY_LAYOUT.superposed).map((wall) => ({ ...wall }))
      : this.withHardwareAmplitudes(physics.findSuperposedWalls(map.maze, map.bitstring), map);

    window.quantumWorld = physics.createMazeWorld(map.maze, { cellSize, superposed });
    if (!lobby) this.prepareDoorSuperposition(map);

    if (!lobby) map.stairs = this.doorCell(map.doorCandidates, map.stairs);
    this.mapInfo = {
      stairs: map.stairs, doorCandidates: map.doorCandidates || [], origin, cellSize, height, lobby, bitstring: map.bitstring, corridor: map.corridor || null,
      // Qual qubit gerou cada região (mini-quadro do HUD); a decoerência atualiza o bit.
      regions: (map.regions || []).map((region) => ({ ...region })),
    };
    this.superposedEls = new Map();
    this.rebuildWalls();

    const { panels, fixtures } = buildLightPanels(map.maze, {
      origin,
      cellSize,
      height,
      random: this.seededRandom(map.bitstring),
      offChance: lobby ? 0 : 0.3,
    });
    this.addStaticMesh('light-panels', panels, this.materials.lightPanel);
    window.quantumLightFixtures = fixtures;

    // Poolrooms: piscinas fundas no miolo das salas abertas, com borda seca.
    if (!lobby && this.theme.water) this.rebuildWater([map.stairs]);

    // Paredes em superposição continuam separadas porque mudam de material.
    superposed.forEach((wall) => this.addSuperposedWall(wall));

    if (lobby) buildLobby(this.el, origin, cellSize);

    // Lobby do operador no duo: sem porta amarela (a porta do corredor fica no lugar).
    if ((this.data.stairsVisible || lobby) && !map.corridor) {
      this.addStairs(map.stairs, origin, cellSize);
    }

    if (lobby) this.addLobbyItems(origin, cellSize);
    else this.addItems(map, origin, cellSize);
    this.reportItems();
    this.el.setAttribute('data-map-state', map.state);
    window.quantumMapStats = {
      renders: (window.quantumMapStats?.renders ?? 0) + 1,
      bitstring: map.bitstring,
      stairsVisible: this.data.stairsVisible,
      stairs: `${map.stairs.x},${map.stairs.z}`,
      doorModel: Boolean(document.querySelector('#door-yellow-model')?.data),
    };
    this.el.sceneEl.emit('maze-world-updated', { stairs: map.stairs, items: this.itemCells, lobby, corridor: map.corridor || null });
  },

  // Piscinas "sem fundo" das Poolrooms. O jogador não entra na água
  // (window.quantumWorld.water bloqueia como parede, ver maze-physics.js) e o
  // monstro da água só anda nela. Opaca, para o chão não aparecer: perto da
  // borda tem um tom verde-água e escurece até o preto no meio (cor por vértice).
  // Refeita quando a decoerência reorganiza um trecho do andar.
  rebuildWater(keepDry = []) {
    const world = window.quantumWorld;
    const info = this.mapInfo;
    if (!world || !info || info.lobby || !this.theme.water) return;
    const name = 'water';
    [name, 'bridges', 'coping'].forEach((entry) => {
      const old = this.el.getObject3D(entry);
      if (!old) return;
      old.geometry.dispose();
      this.el.removeObject3D(entry);
      this.staticMeshes = (this.staticMeshes || []).filter((other) => other !== entry);
    });
    const head = document.getElementById('player-head')?.object3D.position;
    const playerCell = head && window.quantumPhysics?.worldToCell(world, head.x, head.z);
    world.water = planPools(world.maze, info.regions, {
      keepDry: [...keepDry, ...(info.doorCandidates || []), info.stairs, ...(this.itemCells || []), playerCell],
    });
    // Pontes: o jogador anda por cima; para o monstro continuam sendo água.
    world.bridges = world.water.bridges || new Set();
    const toCell = (cell) => {
      const [x, z] = cell.split(',').map(Number);
      return { x, z };
    };
    const bridges = [...world.bridges].map(toCell);
    const cells = [...world.water].map(toCell).concat(bridges);
    const shade = waterShade(cells, { falloff: 1.4 });
    const water = buildFloorQuads(cells, {
      origin: info.origin, cellSize: info.cellSize, y: 0.03,
      colorAt: (x, z, sx, sz) => {
        const t = shade(x, z, sx, sz);
        return [0.005 + 0.45 * t, 0.012 + 0.75 * t, 0.018 + 0.75 * t];
      },
    });
    this.addStaticMesh(name, water, this.materials.water);
    const mesh = this.el.getObject3D(name);
    if (mesh) mesh.renderOrder = 2;
    this.addStaticMesh('bridges', buildSlabs(bridges, { origin: info.origin, cellSize: info.cellSize }), this.materials.wall);
    const swim = new Set([...world.water, ...world.bridges]);
    this.addStaticMesh('coping', buildPoolCoping(swim, { origin: info.origin, cellSize: info.cellSize }), this.materials.baseboard);
    this.el.sceneEl.emit('pool-water-updated', { cells, bridges });
  },

  // Paredes fixas viram um único mesh (poucas draw calls no Quest). Refeito
  // quando um trecho fora da vista se reorganiza (decoerência) ou a porta abre.
  rebuildWalls() {
    const world = window.quantumWorld;
    const info = this.mapInfo;
    if (!world || !info) return;
    ['walls', 'baseboards'].forEach((name) => {
      const mesh = this.el.getObject3D(name);
      if (!mesh) return;
      mesh.geometry.dispose();
      this.el.removeObject3D(name);
      this.staticMeshes = (this.staticMeshes || []).filter((entry) => entry !== name);
    });
    const { walls, baseboards } = buildWallGeometry(world.maze, {
      origin: info.origin,
      cellSize: info.cellSize,
      height: info.height,
      tile: this.theme.wallTile,
      isStatic: (x, z) => !world.superposed.has(`${x},${z}`),
      doorway: (this.data.stairsVisible || info.lobby) && !info.corridor ? info.stairs : null,
    });
    this.addStaticMesh('walls', walls, this.materials.wall);
    this.addStaticMesh('baseboards', baseboards, this.materials.baseboard);
  },

  // HÍBRIDO COM O HARDWARE. As medições do computador quântico da IBM para este
  // andar (banco gravado) dão a chance de cada qubit valer 1. Cada parede em
  // superposição nasce com essa chance de ser passagem: o ângulo RY é escolhido
  // para que sin²(θ/2) = P(qubit da região dela = 1).
  hardwareEntry() {
    const bank = window.quantumBank?.data;
    return bank ? window.quantumBank.pickEntry(bank, this.data.floor) : null;
  },

  withHardwareAmplitudes(walls, map) {
    const entry = this.hardwareEntry();
    const regions = map.regions || [];
    if (!entry || !regions.length || !window.quantumBank?.qubitMarginals) return walls;
    const marginals = window.quantumBank.qubitMarginals(entry.counts);
    const inside = (x, z) => regions.find((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
    return walls.map((wall) => {
      // Parede na fronteira: usa a região vizinha.
      const region = inside(wall.x, wall.z) || inside(wall.x - 1, wall.z) || inside(wall.x + 1, wall.z)
        || inside(wall.x, wall.z - 1) || inside(wall.x, wall.z + 1);
      if (!region) return wall;
      const p = marginals[region.qubit];
      return { ...wall, offset: Number((2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, p))))).toFixed(4)), qubit: region.qubit };
    });
  },

  // A porta vira 2 qubits no simulador, com as amplitudes iniciais tiradas das
  // frequências do hardware (mesma regra do sorteio: valor do bitstring módulo
  // o número de posições). Ela só colapsa quando o QPS mede.
  prepareDoorSuperposition(map) {
    const physics = window.quantumPhysics;
    const n = map.doorCandidates?.length || 0;
    if (!n || !physics?.setDoorSuperposition) return;
    const entry = this.hardwareEntry();
    const probs = Array(n).fill(0);
    let total = 0;
    Object.entries(entry?.counts || {}).forEach(([bits, count]) => {
      probs[(Number.parseInt(bits, 2) || 0) % n] += count;
      total += count;
    });
    const door = physics.setDoorSuperposition(window.quantumWorld, total ? probs.map((c) => c / total) : Array(n).fill(1 / n));
    door.source = entry?.source || 'uniforme';
    door.backend = entry?.backend || null;
    // Porta já medida (andar retomado do salvamento): estado colapsado nela.
    if (this.data.door >= 0) {
      door.reg.re.fill(0);
      door.reg.im.fill(0);
      door.reg.re[this.data.door] = 1;
      door.measured = this.data.door;
    }
  },

  addSuperposedWall({ x, z, offset }) {
    const { origin, cellSize, height } = this.mapInfo;
    const wall = document.createElement('a-box');
    wall.setAttribute('superposed-wall', { offset, x, z });
    wall.setAttribute('width', cellSize + 0.01);
    wall.setAttribute('height', height);
    wall.setAttribute('depth', cellSize + 0.01);
    wall.setAttribute('position', `${origin + x * cellSize} ${height / 2} ${origin + z * cellSize}`);
    wall.setAttribute('backrooms-wall', `texture: ${this.theme.superposedTexture}; repeat: 1 1; offset: 0 0; textureScale: ${this.theme.wallTile}`);
    this.el.appendChild(wall);
    this.superposedEls.set(`${x},${z}`, wall);
    window.quantumWorld?.superposed.set(`${x},${z}`, offset);
  },

  // Chamado pela decoerência depois de reorganizar um setor (já mudado em
  // quantumWorld.maze): troca as paredes em superposição do setor e refaz o mesh.
  applySectorChange(sector, superposed = []) {
    const world = window.quantumWorld;
    if (!world || !this.mapInfo) return;
    superposed = this.withHardwareAmplitudes(superposed, { regions: this.mapInfo.regions, maze: world.maze });
    [...this.superposedEls.entries()].forEach(([key, el]) => {
      const [x, z] = key.split(',').map(Number);
      if (x < sector.minX || x > sector.maxX || z < sector.minZ || z > sector.maxZ) return;
      el.parentNode?.removeChild(el);
      this.superposedEls.delete(key);
      world.superposed.delete(key);
      world.collapsed.delete(key);
    });
    superposed.forEach((wall) => this.addSuperposedWall(wall));
    this.rebuildWalls();
    this.rebuildWater();
  },

  // Modo cooperativo: o operador manda o labirinto inteiro (uma linha de texto
  // por fileira) e as paredes em superposição. Só o que mudou é refeito.
  applyWorldState(rows, superposed = [], regionBits = '') {
    const world = window.quantumWorld;
    if (!world || !this.mapInfo || this.mapInfo.lobby || rows?.length !== world.size) return false;
    let changed = false;
    rows.forEach((row, z) => {
      for (let x = 0; x < world.size; x += 1) {
        const value = row[x] === '#' ? '#' : '.';
        if (world.maze[z][x] !== value) {
          world.maze[z][x] = value;
          changed = true;
        }
      }
    });
    const next = new Map(superposed.map((wall) => [`${wall.x},${wall.z}`, wall]));
    [...this.superposedEls.entries()].forEach(([key, el]) => {
      if (next.has(key) && next.get(key).offset === world.superposed.get(key)) return;
      el.parentNode?.removeChild(el);
      this.superposedEls.delete(key);
      world.superposed.delete(key);
      world.collapsed.delete(key);
      changed = true;
    });
    next.forEach((wall, key) => {
      if (this.superposedEls.has(key)) return;
      this.addSuperposedWall(wall);
      changed = true;
    });
    [...String(regionBits)].forEach((bit, qubit) => {
      const region = this.mapInfo.regions?.[qubit];
      if (!region || region.bit === bit) return;
      region.bit = bit;
      region.type = bit === '1' ? 'sala aberta' : 'corredores';
    });
    if (changed) this.rebuildWalls();
    return changed;
  },

  // Um QPS por andar (até ser coletado) e garrafas de Água de Amêndoa espalhadas.
  addItems(map, origin, cellSize) {
    // Itens nunca caem na água das Poolrooms (o jogador não entra nela).
    const water = [...(window.quantumWorld?.water || []), ...(window.quantumWorld?.bridges || [])].map((cell) => {
      const [x, z] = cell.split(',').map(Number);
      return { x, z };
    });
    const exclude = [
      ...water,
      { x: 1, z: 1 }, { x: 2, z: 1 }, { x: 1, z: 2 },
      { x: map.stairs.x, z: map.stairs.z },
    ];
    const cells = window.quantumPhysics.pickFloorCells(map.maze, map.bitstring, 3, exclude);
    // Os props evitam estas células para não esconder as garrafas. O QPS não
    // fica mais nos andares: o jogador pega no lobby e leva consigo.
    this.itemCells = cells.slice(1);
    const items = [
      { type: 'almond-water', cell: cells[1] },
      { type: 'almond-water', cell: cells[2] },
    ];
    // Duo: na última fase do explorador fica o REPELENTE DE SORRISOS (a última
    // porta só abre com ele; é o que afasta os partygoers do operador).
    const coop = window.quantumCoop;
    const lastPhase = coop?.active && coop.role === 'explorer' && coop.kind === 'phase' &&
      coop.phase >= (coop.floor?.phases ?? 5);
    if (lastPhase && !window.quantumPlayer?.repellent && cells[0]) {
      items.push({ type: 'repellent', cell: cells[0] });
      this.itemCells.push(cells[0]);
    }

    items.forEach(({ type, cell }, index) => {
      const id = `${this.data.floor}-${type}-${index + 1}`;
      if (!cell || this.consumed.has(id)) return;

      let item;
      if (type === 'qps') item = this.createQps();
      else if (type === 'repellent') item = this.createGear('repellent');
      else item = this.createAlmondWater();
      const y = type === 'repellent' ? 0.9 : 1.05;
      item.setAttribute('position', `${origin + cell.x * cellSize} ${y} ${origin + cell.z * cellSize}`);
      item.dataset.item = type;
      item.dataset.itemId = id;
      item.dataset.cellX = cell.x;
      item.dataset.cellZ = cell.z;
      this.el.appendChild(item);
    });
  },

  // Duo: o explorador conta ao operador onde estão as garrafas e o repelente
  // deste andar (o operador mostra no mapa dele). No lobby manda lista vazia.
  reportItems() {
    const coop = window.quantumCoop;
    if (!coop?.active || coop.role !== 'explorer' || typeof coop.send !== 'function') return;
    const items = this.data.floor === 0 ? [] : [...this.el.querySelectorAll('[data-item][data-cell-x]')]
      .filter((el) => !el.dataset.consumed && !this.consumed.has(el.dataset.itemId))
      .map((el) => ({ type: el.dataset.item, x: Number(el.dataset.cellX), z: Number(el.dataset.cellZ) }));
    coop.send({ t: 'items', items });
  },

  // Lobby: os três equipamentos (cada um na mesa da sua estação; ficam com o
  // jogador o jogo todo) e uma Água de Amêndoa de treino.
  addLobbyItems(origin, cellSize) {
    const { almondWater, qps, qlink, visor } = window.LOBBY_LAYOUT.items;
    this.itemCells = [almondWater];
    this.lobbyItems = [
      { type: 'almond-water', cell: almondWater, id: '0-almond-water-0', origin, cellSize },
    ];
    const gear = window.quantumPlayer?.gear || {};
    [['qlink', qlink], ['visor', visor], ['qps', qps]].forEach(([type, cell]) => {
      if (!gear[type]) this.lobbyItems.push({ type, cell, id: `0-${type}`, origin, cellSize, persistent: true });
    });
    this.lobbyItems.forEach((def) => {
      if (!this.consumed.has(def.id)) this.spawnLobbyItem(def);
    });
  },

  spawnLobbyItem({ type, cell, id, origin, cellSize, persistent }) {
    const item = type === 'almond-water' ? this.createAlmondWater() : this.createGear(type);
    const y = cell.y ?? 1.05;
    item.setAttribute('position', `${origin + cell.x * cellSize} ${y} ${origin + cell.z * cellSize}`);
    item.dataset.item = type;
    item.dataset.itemId = id;
    // O QPS do lobby é o de verdade (persistente); a garrafa é de treino.
    item.dataset.training = persistent ? 'false' : 'true';
    this.el.appendChild(item);
  },

  // Equipamentos: relógio (Q-LINK), óculos (Visor Zeta) e chip (QPS). Os
  // modelos são pequenos de verdade (o chip tem 4 cm), então vêm ampliados.
  createGear(type) {
    const config = {
      qps: { model: '#chip-qps-model', scale: 4, color: '#44ffcc' },
      qlink: { model: '#relogio-qlink-model', scale: 1.6, color: '#ff9a3c' },
      visor: { model: '#oculos-zeta-model', scale: 1.6, color: '#b46bff' },
      // Lata de spray: o modelo vem em outra escala; ajusta para ~24 cm.
      repellent: { model: 'url(assets/models/smile-repellent.glb)', scale: 1, color: '#ff4fd8', size: 0.24 },
    }[type];
    const gear = document.createElement('a-entity');
    const model = document.createElement('a-entity');
    model.setAttribute('gltf-model', config.model);
    model.setAttribute('scale', `${config.scale} ${config.scale} ${config.scale}`);
    // Apoia o modelo no tampo: a base fica na altura do item e o centro no eixo
    // do giro (os modelos do pack não vêm centralizados).
    model.addEventListener('model-loaded', () => {
      gear.object3D.updateMatrixWorld(true);
      if (config.size) {
        const raw = new THREE.Box3().setFromObject(model.object3D).getSize(new THREE.Vector3());
        const largest = Math.max(raw.x, raw.y, raw.z);
        if (largest > 0) model.object3D.scale.multiplyScalar(config.size / largest);
        gear.object3D.updateMatrixWorld(true);
      }
      const box = new THREE.Box3().setFromObject(model.object3D);
      if (box.isEmpty()) return;
      const center = gear.object3D.worldToLocal(box.getCenter(new THREE.Vector3()));
      const base = gear.object3D.worldToLocal(new THREE.Vector3(0, box.min.y, 0).setX(box.getCenter(new THREE.Vector3()).x).setZ(box.getCenter(new THREE.Vector3()).z));
      model.object3D.position.x -= center.x;
      model.object3D.position.z -= center.z;
      model.object3D.position.y -= base.y;
    });
    const glow = document.createElement('a-entity');
    glow.setAttribute('light', `type: point; color: ${config.color}; intensity: 0.5; distance: 1.6`);
    glow.setAttribute('position', '0 0.15 0');
    gear.append(model, glow);
    gear.classList.add('clickable');
    gear.dataset.gear = type;
    gear.setAttribute('animation', 'property: rotation; to: 0 360 0; loop: true; dur: 16000; easing: linear');
    return gear;
  },

  createAlmondWater() {
    const bottle = document.createElement('a-entity');
    // Modelo "Almond Water [Backrooms]" (CrZ, CC BY 4.0): ~4,3 unidades de altura,
    // já centralizado na origem. Escala para ~22 cm no ponto do item.
    const model = document.createElement('a-entity');
    model.setAttribute('gltf-model', '#almond-water-model');
    model.setAttribute('scale', '0.0515 0.0515 0.0515');
    bottle.appendChild(model);
    // Brilho próprio (emissive) para a garrafa não sumir no escuro, sem luz extra.
    model.addEventListener('model-loaded', () => {
      model.object3D.traverse((object) => {
        if (!object.isMesh || !object.material) return;
        object.material.emissive?.set('#6b5a30');
        object.material.emissiveIntensity = 0.6;
      });
    });
    bottle.setAttribute('animation', 'property: rotation; to: 0 360 0; loop: true; dur: 9000; easing: linear');
    return bottle;
  },

  // Porta amarela (PSX Liminal Kit) embutida na parede, com escuridão atrás.
  addStairs(stairsCell, origin, cellSize) {
    const wall = stairsCell.wall || { dx: 0, dz: 1 };
    const half = cellSize / 2;
    const faceX = origin + stairsCell.x * cellSize + wall.dx * half;
    const faceZ = origin + stairsCell.z * cellSize + wall.dz * half;
    const stairs = document.createElement('a-entity');

    stairs.setAttribute('id', 'stairs');
    stairs.setAttribute('position', `${faceX} 0 ${faceZ}`);
    // A frente da porta (+Z do modelo) fica virada para dentro da sala.
    stairs.setAttribute('rotation', `0 ${THREE.MathUtils.radToDeg(Math.atan2(-wall.dx, -wall.dz))} 0`);
    stairs.setAttribute('data-stairs', 'true');

    const door = document.createElement('a-entity');
    door.setAttribute('gltf-model', '#door-yellow-model');
    door.setAttribute('door-proximity-animation', 'target: #player-head; radius: 2.5');
    door.setAttribute('class', 'door-yellow');
    stairs.appendChild(door);

    // Escuridão: uma caixa preta por dentro, no vão da parede atrás da porta.
    const darkness = document.createElement('a-entity');
    darkness.setAttribute('geometry', 'primitive: box; width: 0.98; height: 2.19; depth: 1.2');
    darkness.setAttribute('material', 'shader: flat; color: #000000; side: back; fog: false');
    // Fundo 4 mm acima do carpete para cobrir o chão dentro do vão.
    darkness.setAttribute('position', '0 1.099 -0.6');
    stairs.appendChild(darkness);

    // Brilho ciano pulsando na frente da porta para ela ser achada no escuro.
    const glow = document.createElement('a-entity');
    glow.setAttribute('light', 'type: point; color: #44ffcc; intensity: 0.6; distance: 3.5');
    glow.setAttribute('position', '0 2.0 0.5');
    glow.setAttribute('animation', 'property: light.intensity; from: 0.25; to: 0.8; dir: alternate; loop: true; dur: 900');
    stairs.appendChild(glow);

    const trigger = document.createElement('a-box');
    trigger.setAttribute('id', 'stairs-trigger');
    trigger.setAttribute('visible', 'false');
    trigger.setAttribute('width', '1');
    trigger.setAttribute('height', '2.2');
    trigger.setAttribute('depth', '0.4');
    trigger.setAttribute('position', '0 1 0');
    trigger.setAttribute('class', 'stairs-collider');
    trigger.setAttribute('floor-transition', 'target: #player-head; radius: 0.75');
    stairs.appendChild(trigger);

    // Último andar do modo história: a porta é a SAÍDA. Placa verde acesa em
    // cima e luz branca forte, para dar para achar de longe mesmo na névoa vermelha.
    if (window.quantumPlayer?.finalExit && this.data.floor > 0) {
      glow.setAttribute('light', 'type: point; color: #ffffff; intensity: 1.6; distance: 7');
      glow.setAttribute('animation', 'property: light.intensity; from: 1.0; to: 2.2; dir: alternate; loop: true; dur: 700');
      const sign = document.createElement('a-entity');
      sign.setAttribute('position', '0 2.45 0.06');
      // O texto do canvas-text tem fonte fixa: a placa fica grande pela escala.
      sign.setAttribute('scale', '2.4 2.4 1');
      sign.setAttribute('canvas-text', { value: 'SAÍDA', align: 'center', color: '#3dff7a', width: 0.32, overlay: false, style: 'terminal' });
      sign.setAttribute('id', 'exit-sign');
      stairs.appendChild(sign);
      // Do outro lado da porta, em vez de escuridão, luz forte.
      darkness.setAttribute('material', 'shader: flat; color: #fff6dc; side: back; fog: false');
    }

    this.el.appendChild(stairs);
  },

  createMaterials(theme = mapTheme('backrooms')) {
    const loader = new THREE.TextureLoader();
    const texture = (src, color = true) => {
      const map = loader.load(src);
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.anisotropy = 4;
      if (color && 'colorSpace' in map) map.colorSpace = THREE.SRGBColorSpace;
      return map;
    };
    const pool = theme.id === 'poolrooms';

    const materials = {
      wall: new THREE.MeshStandardMaterial({
        map: texture(theme.wallTexture),
        normalMap: pool ? texture('assets/textures/poolrooms/tile-normal.png', false) : null,
        // Azulejo brilha um pouco; o papel de parede é fosco.
        roughness: pool ? 0.4 : 0.95,
        metalness: 0,
      }),
      baseboard: new THREE.MeshStandardMaterial({ color: theme.baseboardColor, roughness: pool ? 0.5 : 0.8, metalness: 0 }),
      lightPanel: new THREE.MeshBasicMaterial({
        map: theme.lightPanel.texture ? texture(theme.lightPanel.texture) : null,
        vertexColors: true,
        color: theme.lightPanel.color,
      }),
    };
    if (theme.water) materials.water = this.createWaterMaterial();
    return materials;
  },

  // Água das Poolrooms, "sem fundo": opaca e escura, só com ondulações fracas
  // na superfície (canvas que desliza devagar no tick). Olhando para baixo é um
  // poço preto; de lado (ângulo rasante) a superfície reflete um verde-água
  // frio, como água muito funda. As luzes do teto viram brilhos (pouca rugosidade).
  createWaterMaterial() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#3a8f93';
    ctx.fillRect(0, 0, 256, 256);
    const random = this.seededRandom('1011');
    ctx.strokeStyle = 'rgba(190, 255, 250, 0.16)';
    ctx.lineWidth = 1.5;
    for (let index = 0; index < 60; index += 1) {
      const x = random() * 256;
      const y = random() * 256;
      const r = 8 + random() * 22;
      // Desenha nas 9 posições vizinhas para a textura repetir sem emenda.
      for (let ox = -256; ox <= 256; ox += 256) {
        for (let oy = -256; oy <= 256; oy += 256) {
          ctx.beginPath();
          ctx.ellipse(x + ox, y + oy, r, r * (0.4 + random() * 0.4), random() * Math.PI, 0, Math.PI * 1.4);
          ctx.stroke();
        }
      }
    }
    const map = new THREE.CanvasTexture(canvas);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    if ('colorSpace' in map) map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardMaterial({
      map,
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.06,
      metalness: 0,
    });
    material.onBeforeCompile = (shader) => {
      const hook = shader.fragmentShader.includes('#include <opaque_fragment>')
        ? '#include <opaque_fragment>'
        : '#include <output_fragment>';
      shader.fragmentShader = shader.fragmentShader.replace(hook, `
        // Fresnel: de cima, abismo; de lado, reflexo frio da superfície.
        float waterFacing = clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0);
        float waterFresnel = pow(1.0 - waterFacing, 4.0);
        outgoingLight = outgoingLight * (0.25 + 0.75 * waterFresnel) + vec3(0.02, 0.09, 0.1) * waterFresnel;
        ${hook}`);
    };
    return material;
  },

  tick(time) {
    const map = this.materials?.water?.map;
    if (!map) return;
    map.offset.set((time * 0.000012) % 1, (time * 0.000007) % 1);
  },

  addStaticMesh(name, buffers, material) {
    if (buffers.indices.length === 0) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffers.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(buffers.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(buffers.uvs, 2));
    if (buffers.colors.length > 0) {
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(buffers.colors, 3));
    }
    geometry.setIndex(buffers.indices);
    geometry.computeBoundingSphere();
    this.el.setObject3D(name, new THREE.Mesh(geometry, material));
    this.staticMeshes = [...(this.staticMeshes || []), name];
  },

  clearStaticMeshes() {
    (this.staticMeshes || []).forEach((name) => {
      const mesh = this.el.getObject3D(name);
      if (!mesh) return;
      mesh.geometry.dispose();
      this.el.removeObject3D(name);
    });
    this.staticMeshes = [];
  },

  seededRandom(bitstring) {
    let seed = Number.parseInt(bitstring, 2) + 7 || 7;
    return () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
  },
});
