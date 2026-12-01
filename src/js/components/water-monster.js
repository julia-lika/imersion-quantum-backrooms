// Monstro das Poolrooms: um busto escuro GIGANTE que nada só pela água
// (piscinas fundas e os canais que as ligam; ver planPools em map-themes.js).
// Vagando, a cabeça inteira fica para fora. Quando o jogador está no alcance, ele
// segue pela água (busca em largura pelos canais) até o ponto mais perto dele e
// emerge até o peito. Debaixo de uma ponte ele mergulha e reaparece do outro
// lado. Perto da borda a sanidade despenca (phase-zero lê
// window.quantumPlayer.waterMonster). Ele nunca sai da água.
const MONSTER_N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

AFRAME.registerComponent('water-monster', {
  schema: {
    player: { type: 'selector', default: '#player-head' },
    // Velocidade em m/s vagando e caçando.
    speed: { type: 'number', default: 0.6 },
    huntSpeed: { type: 'number', default: 1.3 },
    // Alcance (células, em linha reta) em que ele sente o jogador e vem atrás.
    // 40 = o andar inteiro (23 x 23): ele sempre segue pelos canais.
    senseCells: { type: 'number', default: 40 },
    // O busto tem 2 unidades de altura: 1,35 = ~2,7 m de altura e 2,6 m de ombros.
    scale: { type: 'number', default: 1.35 },
  },

  init() {
    this.water = new Set();
    this.bridges = new Set();
    this.cell = null;
    this.target = null;
    this.previous = null;
    this.rise = 0;
    this.dive = 0;
    this.yaw = 0;
    this.headPosition = new THREE.Vector3();
    this.model = document.createElement('a-entity');
    this.model.setAttribute('gltf-model', '#water-monster-model');
    this.model.setAttribute('scale', `${this.data.scale} ${this.data.scale} ${this.data.scale}`);
    this.model.addEventListener('model-loaded', () => {
      // As normais suaves já vêm no GLB (calculadas sem as costuras de UV;
      // recalcular aqui deixaria riscos nas costuras). A textura original é quase
      // preta (média ~5%): clareia 4x e dá um brilho de pele molhada para o
      // rosto e os ombros terem forma, em vez de virar uma mancha preta.
      this.model.object3D.traverse((object) => {
        if (!object.isMesh) return;
        if (!object.geometry.attributes.normal) object.geometry.computeVertexNormals();
        object.material.flatShading = false;
        object.material.color.setRGB(4, 4.4, 4.4);
        object.material.roughness = 0.28;
        object.material.metalness = 0.05;
        // Os olhos brilham: o GLB traz uma máscara de emissão só com os olhos
        // pintados (o resto do corpo não emite nada).
        if (object.material.emissiveMap) {
          object.material.emissive.set('#ffffff');
          object.material.emissiveIntensity = 1.6;
        }
        object.material.needsUpdate = true;
      });
    });
    this.el.appendChild(this.model);
    // Luz fria presa ao monstro, na frente e acima do rosto: ele sempre fica
    // iluminado de quem olha, mesmo longe das luminárias.
    this.light = document.createElement('a-entity');
    this.light.setAttribute('light', 'type: point; color: #bff6ff; intensity: 1.4; distance: 6; decay: 1.2');
    this.light.setAttribute('position', `0 ${this.data.scale * 1.1} ${this.data.scale * 1.6}`);
    this.el.appendChild(this.light);
    this.el.object3D.visible = false;

    this.onWater = ({ detail }) => {
      const key = ({ x, z }) => `${x},${z}`;
      this.water = new Set((detail?.cells || []).map(key));
      this.bridges = new Set((detail?.bridges || []).map(key));
      this.place();
    };
    this.onWorld = () => {
      // Andar novo: até o quantum-map mandar a água nova, o monstro some.
      const world = window.quantumWorld;
      this.water = new Set([...(world?.water || []), ...(world?.bridges || [])]);
      this.bridges = new Set(world?.bridges || []);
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

  // Nasce na água mais longe do jogador (fora das pontes); se a água mudou
  // (decoerência) e a célula dele secou, reaparece na água mais próxima.
  place() {
    if (!this.active()) {
      this.el.object3D.visible = false;
      if (window.quantumPlayer) window.quantumPlayer.waterMonster = null;
      return;
    }
    const cells = [...this.water].filter((k) => !this.bridges.has(k)).map((k) => {
      const [x, z] = k.split(',').map(Number);
      return { x, z };
    });
    const from = this.cell || this.playerCell();
    const dist = (c) => (c.x - from.x) ** 2 + (c.z - from.z) ** 2;
    const keep = this.cell && this.water.has(this.key(this.cell));
    if (!keep && cells.length) {
      const sorted = cells.sort((a, b) => dist(a) - dist(b));
      this.cell = this.cell ? sorted[0] : sorted[sorted.length - 1];
      const center = window.quantumPhysics.cellToWorld(window.quantumWorld, this.cell.x, this.cell.z);
      this.el.object3D.position.set(center.x, 0, center.z);
      this.target = null;
      this.previous = null;
    }
    if (this.target && !this.water.has(this.key(this.target))) this.target = null;
    this.el.object3D.visible = Boolean(this.cell);
  },

  // Caçando: primeiro passo do caminho pela água até a célula de água mais
  // perto do jogador. Vagando: uma vizinha qualquer (evita voltar para trás).
  chooseNext(hunting, player) {
    const neighbors = (cell) => MONSTER_N4
      .map(([dx, dz]) => ({ x: cell.x + dx, z: cell.z + dz }))
      .filter((c) => this.water.has(this.key(c)));
    if (hunting) {
      const d = (c) => (c.x - player.x) ** 2 + (c.z - player.z) ** 2;
      const parent = new Map([[this.key(this.cell), null]]);
      const queue = [this.cell];
      let best = this.cell;
      for (let i = 0; i < queue.length; i += 1) {
        const cell = queue[i];
        if (d(cell) < d(best)) best = cell;
        neighbors(cell).forEach((next) => {
          const k = this.key(next);
          if (parent.has(k)) return;
          parent.set(k, cell);
          queue.push(next);
        });
      }
      if (best === this.cell) return null;
      let step = best;
      while (parent.get(this.key(step)) && this.key(parent.get(this.key(step))) !== this.key(this.cell)) {
        step = parent.get(this.key(step));
      }
      return step;
    }
    const options = neighbors(this.cell);
    if (!options.length) return null;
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

    if (!this.target) this.target = this.chooseNext(hunting, player);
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
    if (hunting && gap < 5) this.turnTo(Math.atan2(this.headPosition.x - position.x, this.headPosition.z - position.z), dt);
    // Emerge até o peito quando o jogador está a menos de ~4,5 m.
    const wantRise = hunting ? Math.min(1, Math.max(0, (4.5 - gap) / 2)) : 0;
    this.rise += (wantRise - this.rise) * Math.min(1, dt * 1.8);
    // Debaixo de ponte: mergulha (some sob a laje) e volta do outro lado.
    const underBridge = this.bridges.has(this.key(this.cell)) || (this.target && this.bridges.has(this.key(this.target)));
    this.dive += ((underBridge ? 1 : 0) - this.dive) * Math.min(1, dt * 3);
    const s = this.data.scale;
    const bob = Math.sin(time / 650) * 0.05;
    // Linha d'água no modelo (y de -1 a 1): no peito vagando (cabeça e ombros
    // para fora), quase na base do busto quando emerge perto do jogador, e
    // acima da cabeça debaixo de ponte. Água em y = 0,03.
    const waterline = -0.42 - 0.43 * this.rise + 1.7 * this.dive;
    position.y = 0.03 - waterline * s + bob;
    this.el.object3D.rotation.y = this.yaw;

    if (window.quantumPlayer) {
      window.quantumPlayer.waterMonster = playing ? { distance: gap, risen: Math.max(0, this.rise - this.dive) } : null;
    }
  },

  turnTo(angle, dt) {
    let diff = angle - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.yaw += diff * Math.min(1, dt * 3);
  },
});
