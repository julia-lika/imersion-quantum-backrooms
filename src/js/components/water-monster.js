// Monstro das Poolrooms: um busto escuro que nada só dentro das piscinas fundas
// (window.quantumWorld.water). Longe do jogador ele fica quase todo submerso,
// só com o alto da cabeça para fora, e vagueia pela água. Quando o jogador anda
// pela borda perto da piscina, ele nada até a célula de água mais próxima dele
// e emerge até o peito. Encostado na borda, a sanidade despenca (phase-zero lê
// window.quantumPlayer.waterMonster). Ele nunca sai da água: a borda seca é o
// lugar seguro, desde que se mantenha distância.
const MONSTER_N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

AFRAME.registerComponent('water-monster', {
  schema: {
    player: { type: 'selector', default: '#player-head' },
    // Velocidade em m/s (vagando) e caçando.
    speed: { type: 'number', default: 0.55 },
    huntSpeed: { type: 'number', default: 1.15 },
    // Distância (células) em que ele percebe o jogador na borda.
    senseCells: { type: 'number', default: 5 },
    scale: { type: 'number', default: 0.72 },
  },

  init() {
    this.water = new Set();
    this.cell = null;
    this.target = null;
    this.previous = null;
    this.rise = 0;
    this.yaw = 0;
    this.headPosition = new THREE.Vector3();
    this.model = document.createElement('a-entity');
    this.model.setAttribute('gltf-model', '#water-monster-model');
    this.model.setAttribute('scale', `${this.data.scale} ${this.data.scale} ${this.data.scale}`);
    this.model.addEventListener('model-loaded', () => {
      // O modelo veio sem normais: suaviza a malha e deixa a pele molhada.
      this.model.object3D.traverse((object) => {
        if (!object.isMesh) return;
        object.geometry.computeVertexNormals();
        object.material.flatShading = false;
        object.material.roughness = 0.32;
        object.material.metalness = 0.05;
        object.material.needsUpdate = true;
      });
    });
    this.el.appendChild(this.model);
    this.el.object3D.visible = false;

    this.onWater = ({ detail }) => {
      this.water = new Set((detail?.cells || []).map(({ x, z }) => `${x},${z}`));
      this.place();
    };
    this.onWorld = () => {
      // Andar novo: até o quantum-map mandar a água nova, o monstro some.
      this.water = new Set(window.quantumWorld?.water || []);
      this.cell = null;
      this.place();
    };
    this.el.sceneEl.addEventListener('pool-water-updated', this.onWater);
    this.el.sceneEl.addEventListener('maze-world-updated', this.onWorld);
  },

  remove() {
    this.el.sceneEl.removeEventListener('pool-water-updated', this.onWater);
    this.el.sceneEl.removeEventListener('maze-world-updated', this.onWorld);
    if (window.quantumPlayer) window.quantumPlayer.waterMonster = null;
  },

  active() {
    return window.quantumPlayer?.mapTheme === 'poolrooms' && this.water.size > 0 && Boolean(window.quantumWorld);
  },

  key(cell) {
    return `${cell.x},${cell.z}`;
  },

  playerCell() {
    const world = window.quantumWorld;
    this.data.player.object3D.getWorldPosition(this.headPosition);
    return window.quantumPhysics.worldToCell(world, this.headPosition.x, this.headPosition.z);
  },

  // Nasce na água mais longe do jogador; se a piscina mudou (decoerência) e a
  // célula dele secou, reaparece na água mais próxima.
  place() {
    if (!this.active()) {
      this.el.object3D.visible = false;
      if (window.quantumPlayer) window.quantumPlayer.waterMonster = null;
      return;
    }
    const cells = [...this.water].map((k) => {
      const [x, z] = k.split(',').map(Number);
      return { x, z };
    });
    const from = this.cell || this.playerCell();
    const dist = (c) => (c.x - from.x) ** 2 + (c.z - from.z) ** 2;
    const keep = this.cell && this.water.has(this.key(this.cell));
    if (!keep) {
      const sorted = cells.sort((a, b) => dist(a) - dist(b));
      this.cell = this.cell ? sorted[0] : sorted[sorted.length - 1];
      const world = window.quantumWorld;
      const center = window.quantumPhysics.cellToWorld(world, this.cell.x, this.cell.z);
      this.el.object3D.position.set(center.x, 0, center.z);
      this.target = null;
      this.previous = null;
    }
    if (this.target && !this.water.has(this.key(this.target))) this.target = null;
    this.el.object3D.visible = true;
  },

  // Próxima célula de água: caçando, a que mais se aproxima do jogador; vagando,
  // uma vizinha qualquer (evita voltar para trás).
  chooseNext(hunting, player) {
    const options = MONSTER_N4
      .map(([dx, dz]) => ({ x: this.cell.x + dx, z: this.cell.z + dz }))
      .filter((c) => this.water.has(this.key(c)));
    if (!options.length) return null;
    if (hunting) {
      const d = (c) => (c.x - player.x) ** 2 + (c.z - player.z) ** 2;
      const best = options.sort((a, b) => d(a) - d(b))[0];
      return d(best) < d(this.cell) ? best : null;
    }
    const forward = options.filter((c) => !this.previous || this.key(c) !== this.key(this.previous));
    const pool = forward.length ? forward : options;
    return pool[Math.floor(Math.random() * pool.length)];
  },

  tick(time, delta) {
    if (!this.el.object3D.visible || !this.cell || !this.active()) return;
    const dt = Math.min(delta || 16, 100) / 1000;
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    const player = this.playerCell();
    const playing = Boolean(window.quantumPlayer?.active);
    const cellGap = Math.hypot(player.x - this.cell.x, player.z - this.cell.z);
    const hunting = playing && cellGap <= this.data.senseCells;

    if (!this.target) {
      this.target = this.chooseNext(hunting, player);
    }
    const position = this.el.object3D.position;
    if (this.target) {
      const goal = physics.cellToWorld(world, this.target.x, this.target.z);
      const dx = goal.x - position.x;
      const dz = goal.z - position.z;
      const distance = Math.hypot(dx, dz);
      const step = (hunting ? this.data.huntSpeed : this.data.speed) * dt;
      if (distance <= step) {
        position.x = goal.x;
        position.z = goal.z;
        this.previous = this.cell;
        this.cell = this.target;
        this.target = null;
      } else {
        position.x += (dx / distance) * step;
        position.z += (dz / distance) * step;
        this.turnTo(Math.atan2(dx, dz), dt);
      }
    }

    // Distância real (m) até a cabeça do jogador, no plano.
    const gap = Math.hypot(this.headPosition.x - position.x, this.headPosition.z - position.z);
    if (hunting) this.turnTo(Math.atan2(this.headPosition.x - position.x, this.headPosition.z - position.z), dt);
    // Emergir: só a cabeça longe; até o peito quando o jogador está a ~2 m.
    const wantRise = hunting ? Math.min(1, Math.max(0, (3.2 - gap) / 1.6)) : 0;
    this.rise += (wantRise - this.rise) * Math.min(1, dt * 1.8);
    const s = this.data.scale;
    const bob = Math.sin(time / 650) * 0.04;
    // y do modelo: -1 (base do busto) a 1 (alto da cabeça). Água em y = 0,03.
    position.y = 0.03 + (-0.5 + 1.1 * this.rise) * s + bob;
    this.el.object3D.rotation.y = this.yaw;

    if (window.quantumPlayer) {
      window.quantumPlayer.waterMonster = playing ? { distance: gap, risen: this.rise } : null;
    }
  },

  turnTo(angle, dt) {
    let diff = angle - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.yaw += diff * Math.min(1, dt * 3);
  },
});
