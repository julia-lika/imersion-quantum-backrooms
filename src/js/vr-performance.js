// Desempenho no Quest. Carregado logo depois do A-Frame e antes da cena.
//
// 1. Cache de modelos: cada .glb é lido, decodificado e enviado à GPU uma vez
//    só. As outras entidades com o mesmo arquivo recebem um clone que divide
//    geometria e texturas (materiais são clonados, então mudar a cor de um não
//    muda os outros). Antes, cada partygoer, lata ou agente que surgia relia o
//    arquivo inteiro e travava o quadro.
// 2. Orçamento de luzes: as luzes pontuais da cena viram "fontes" e só as mais
//    relevantes (perto do jogador) iluminam, por um conjunto de luzes reais.
//    O tamanho do conjunto (3 a 8) só muda na troca de andar, com a tela
//    escura; no meio do andar o número de luzes nunca muda, então o three.js
//    não recompila todos os shaders quando um brilho surge ou some, e o custo
//    por pixel fica limitado (o lobby tinha 11 luzes acesas ao mesmo tempo).
// 3. Pré-aquecimento: enquanto a tela inicial está aberta, os modelos que
//    aparecem no meio do jogo são carregados, as texturas sobem para a GPU e os
//    shaders são compilados antes de serem necessários.
// 4. WebXR: 72 Hz no Quest por padrão (mais folga por quadro). Opções pela URL:
//    ?hz=90, ?multiview=1, ?fb=0.8 (resolução), ?lights=8, ?perf=1 (log).
(() => {
  if (!window.AFRAME) return;
  const THREE = AFRAME.THREE;
  const params = new URLSearchParams(location.search);
  const LIGHT_BUDGET = Math.max(2, Math.min(12, Number(params.get('lights')) || 8));
  const LIGHT_MIN = Math.min(3, LIGHT_BUDGET);
  const HIDDEN_LAYER = 31;
  const log = params.has('perf') ? (...args) => console.log('[perf]', ...args) : () => {};

  // ---------------------------------------------------------------------------
  // 4. Renderizador (aplicado antes de o A-Frame ler o atributo da cena).
  document.addEventListener('readystatechange', function apply() {
    const scene = document.querySelector('a-scene');
    if (!scene) return;
    document.removeEventListener('readystatechange', apply);
    const renderer = AFRAME.utils.styleParser.parse(scene.getAttribute('renderer') || '');
    if (params.get('hz') === '90') renderer.highRefreshRate = true;
    if (params.get('multiview') === '1') renderer.multiviewStereo = true;
    scene.setAttribute('renderer', AFRAME.utils.styleParser.stringify(renderer));
  });

  // ---------------------------------------------------------------------------
  // 1. Cache de modelos glTF.
  const templates = new Map();

  const keyFor = (src) => {
    try { return new URL(src, document.baseURI).href; } catch (error) { return src; }
  };

  function loadTemplate(loader, src) {
    const key = keyFor(src);
    if (!templates.has(key)) {
      const started = performance.now();
      const promise = loader.loadAsync(src).then((gltf) => {
        const scene = gltf.scene || gltf.scenes[0];
        log('modelo', src, `${Math.round(performance.now() - started)} ms`);
        return { scene, animations: gltf.animations || [] };
      });
      // Falhou: tira do cache para a próxima tentativa refazer o pedido.
      promise.catch(() => templates.delete(key));
      templates.set(key, promise);
    }
    return templates.get(key);
  }

  function parallelTraverse(a, b, callback) {
    callback(a, b);
    for (let i = 0; i < a.children.length; i += 1) parallelTraverse(a.children[i], b.children[i], callback);
  }

  // Clone que funciona com personagens com esqueleto (mesma ideia do
  // SkeletonUtils.clone do three.js) e com materiais próprios por instância.
  function cloneModel(source) {
    const clone = source.clone(true);
    const sourceOf = new Map();
    const cloneOf = new Map();
    parallelTraverse(source, clone, (from, to) => {
      sourceOf.set(to, from);
      cloneOf.set(from, to);
    });
    clone.traverse((node) => {
      if (node.material) {
        node.material = Array.isArray(node.material)
          ? node.material.map((material) => material.clone())
          : node.material.clone();
      }
      if (!node.isSkinnedMesh) return;
      const original = sourceOf.get(node);
      const skeleton = original.skeleton;
      node.skeleton = skeleton.clone();
      node.bindMatrix.copy(original.bindMatrix);
      node.skeleton.bones = skeleton.bones.map((bone) => cloneOf.get(bone));
      node.bind(node.skeleton, node.bindMatrix);
    });
    return clone;
  }

  const gltfComponent = AFRAME.components['gltf-model']?.Component?.prototype;
  if (gltfComponent) {
    gltfComponent.update = function update() {
      const el = this.el;
      const src = this.data;
      this.remove();
      if (!src) return;
      this.ready
        .then(() => loadTemplate(this.loader, src))
        .then((template) => {
          if (src !== this.data) return;
          this.model = cloneModel(template.scene);
          this.model.animations = template.animations;
          el.setObject3D('mesh', this.model);
          el.emit('model-loaded', { format: 'gltf', model: this.model });
        })
        .catch((error) => {
          console.warn('gltf-model:', (error && error.message) || 'Failed to load glTF model', src);
          el.emit('model-error', { format: 'gltf', src });
        });
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Orçamento fixo de luzes pontuais.
  AFRAME.registerSystem('light-budget', {
    init() {
      this.sources = new Set();
      this.state = new Map(); // fonte -> peso do fade (0..1)
      this.slots = [];
      this.camPos = new THREE.Vector3();
      this.tmp = new THREE.Vector3();
      this.lastScan = -Infinity;
      this.size = LIGHT_MIN;
      for (let i = 0; i < LIGHT_BUDGET; i += 1) {
        const light = new THREE.PointLight('#ffffff', 0, 1, 2);
        light.name = `light-budget-${i}`;
        light.userData.lightBudget = true;
        light.visible = i < this.size;
        this.el.object3D.add(light);
        this.slots.push({ light, source: null });
      }
      // Andar novo: ajusta o tamanho do conjunto ao número de luzes do andar.
      this.onWorld = () => {
        clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => this.resize(), 250);
      };
      this.el.addEventListener('maze-world-updated', this.onWorld);
      this.onObject = (event) => {
        const object = event.detail?.object;
        if (object) this.adopt(object);
      };
      this.el.addEventListener('object3dset', this.onObject);
      window.vrPerf = Object.assign(window.vrPerf || {}, { lightBudget: this });
    },

    resize() {
      this.scan();
      let count = 0;
      for (const source of this.sources) if (this.active(source)) count += 1;
      const size = Math.max(LIGHT_MIN, Math.min(LIGHT_BUDGET, count));
      if (size === this.size) return;
      log('luzes', this.size, '->', size, `(${count} fontes acesas)`);
      this.size = size;
      this.slots.forEach((slot, index) => {
        slot.light.visible = index < size;
        if (index >= size) slot.source = null;
      });
      // Os shaders mudam com o número de luzes: recompila os modelos em segundo plano.
      rewarm(this.el);
    },

    adopt(root) {
      root.traverse((object) => {
        if (!object.isPointLight || object.userData.lightBudget || this.sources.has(object)) return;
        // A luz original fica fora da renderização; o orçamento copia os valores dela.
        object.layers.set(HIDDEN_LAYER);
        this.sources.add(object);
        this.state.set(object, 0);
      });
    },

    scan() {
      this.adopt(this.el.object3D);
      for (const source of this.sources) {
        if (!this.inScene(source)) {
          this.sources.delete(source);
          this.state.delete(source);
        }
      }
    },

    inScene(object) {
      let node = object;
      while (node.parent) node = node.parent;
      return node === this.el.object3D;
    },

    active(object) {
      if (object.intensity <= 0) return false;
      let node = object;
      while (node) {
        if (!node.visible) return false;
        node = node.parent;
      }
      return true;
    },

    tick(time) {
      if (time - this.lastScan > 1000) {
        this.lastScan = time;
        this.scan();
      }
      const camera = this.el.camera;
      if (!camera) return;
      camera.getWorldPosition(this.camPos);

      // Relevância: quão perto o alcance da luz chega do jogador.
      const ranked = [];
      for (const source of this.sources) {
        if (!this.active(source)) continue;
        source.getWorldPosition(this.tmp);
        const reach = source.distance > 0 ? source.distance : 1000;
        ranked.push({ source, score: this.tmp.distanceTo(this.camPos) - reach });
      }
      ranked.sort((a, b) => a.score - b.score);
      const slots = this.slots.slice(0, this.size);
      const wanted = new Set(ranked.slice(0, this.size).map((entry) => entry.source));

      // Relógio próprio: o delta do A-Frame pode vir negativo ao trocar para o VR.
      const now = performance.now();
      const elapsed = Math.max(0, Math.min(250, now - (this.lastTick || now)));
      this.lastTick = now;
      const step = elapsed / 250;
      for (const [source, weight] of this.state) {
        const target = wanted.has(source) && this.active(source) ? 1 : 0;
        this.state.set(source, target > weight ? Math.min(1, weight + step) : Math.max(0, weight - step));
      }

      // Uma fonte que saiu continua no slot até apagar; depois o slot é liberado.
      const slotted = new Set();
      for (const slot of slots) {
        if (slot.source && (!this.sources.has(slot.source) || (!wanted.has(slot.source) && !(this.state.get(slot.source) > 0)))) {
          slot.source = null;
        }
        if (slot.source) slotted.add(slot.source);
      }
      for (const { source } of ranked) {
        if (!wanted.has(source) || slotted.has(source)) continue;
        const free = slots.find((slot) => !slot.source);
        if (!free) break;
        free.source = source;
        slotted.add(source);
      }

      for (const slot of slots) {
        const { light, source } = slot;
        if (!source) {
          light.intensity = 0;
          continue;
        }
        light.color.copy(source.color);
        light.intensity = source.intensity * (this.state.get(source) || 0);
        light.distance = source.distance;
        light.decay = source.decay;
        source.getWorldPosition(light.position);
        light.updateMatrixWorld();
      }
    },
  });

  // ---------------------------------------------------------------------------
  // 3. Pré-aquecimento dos modelos que surgem no meio do jogo.
  const PREWARM = [
    'assets/models/partygoer.glb',
    'assets/models/hazmat-agent.glb',
    'assets/models/dead-hazmat-agent.glb',
    'assets/models/smiler-repellent.glb',
    'assets/models/bacteria-backrooms.glb',
    'assets/models/water-monster.glb?v=shape2',
    'assets/models/almond-water.glb?v=2',
    'assets/models/door-yellow.glb',
    'assets/models/relogio-qlink.glb',
    'assets/models/oculos-zeta.glb',
    'assets/models/chip-qps.glb',
    'assets/models/retro-button.glb',
    'assets/models/operator-doorframe.glb',
  ];

  const idle = () => new Promise((resolve) => {
    if (window.requestIdleCallback) requestIdleCallback(() => resolve(), { timeout: 400 });
    else setTimeout(resolve, 60);
  });

  async function warm(sceneEl, src) {
    const loader = new THREE.GLTFLoader();
    const template = await loadTemplate(loader, src).catch(() => null);
    if (!template) return;
    const renderer = sceneEl.renderer;
    const started = performance.now();
    template.scene.traverse((object) => {
      const materials = Array.isArray(object.material) ? object.material : (object.material ? [object.material] : []);
      materials.forEach((material) => {
        Object.values(material).forEach((value) => {
          if (value && value.isTexture) renderer.initTexture(value);
        });
      });
    });
    await compileTemplate(sceneEl, template, src);
    log('aquecido', src, `${Math.round(performance.now() - started)} ms`);
  }

  async function compileTemplate(sceneEl, template, src) {
    const renderer = sceneEl.renderer;
    sceneEl.systems['light-budget']?.scan();
    try {
      if (renderer.compileAsync) await renderer.compileAsync(template.scene, sceneEl.camera, sceneEl.object3D);
      else renderer.compile(template.scene, sceneEl.camera, sceneEl.object3D);
    } catch (error) {
      log('compile falhou', src, error && error.message);
    }
  }

  let rewarmRun = 0;
  async function rewarm(sceneEl) {
    const run = ++rewarmRun;
    for (const [key, promise] of templates) {
      await idle();
      if (run !== rewarmRun) return;
      const template = await promise.catch(() => null);
      if (template) await compileTemplate(sceneEl, template, key);
    }
    log('shaders recompilados para', sceneEl.systems['light-budget']?.size, 'luzes');
  }

  async function prewarm(sceneEl) {
    if (params.get('prewarm') === '0') return;
    for (const src of PREWARM) {
      await idle();
      await warm(sceneEl, src);
    }
    log('pré-aquecimento completo', sceneEl.renderer.info.programs?.length, 'programas');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const sceneEl = document.querySelector('a-scene');
    if (!sceneEl) return;
    const start = () => {
      const fb = Number(params.get('fb'));
      if (fb > 0.3 && fb <= 1.5) sceneEl.renderer.xr.setFramebufferScaleFactor(fb);
      setTimeout(() => prewarm(sceneEl), 500);
    };
    if (sceneEl.hasLoaded) start();
    else sceneEl.addEventListener('loaded', start, { once: true });
  });

  window.vrPerf = Object.assign(window.vrPerf || {}, { templates, cloneModel, LIGHT_BUDGET });
})();
