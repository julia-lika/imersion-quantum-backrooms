// Efeitos curtos que precisam tocar na hora da ação (pegar a garrafa, beber,
// pegar equipamento, clicar no computador). Com new Audio() o navegador só
// começa a baixar/decodificar o arquivo no momento do toque, e o som chega
// atrasado. Aqui os arquivos são baixados e decodificados no início, o
// silêncio do começo é pulado e cada toque sai na hora (Web Audio).
(function () {
  const PRELOAD = [
    'assets/audio/almond-pickup.mp3',
    'assets/audio/almond-gulp.mp3',
    'assets/audio/gear-pickup.mp3',
    'assets/audio/computer-click.mp3',
    'assets/audio/sanity-jumpscare.mp3',
  ];
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = Context ? new Context() : null;
  const sounds = new Map();

  // Primeiro instante com som de verdade (pula o silêncio do começo).
  function soundStart(buffer, threshold = 0.01) {
    let first = buffer.length;
    for (let c = 0; c < buffer.numberOfChannels; c += 1) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < Math.min(first, data.length); i += 1) {
        if (Math.abs(data[i]) > threshold) {
          first = i;
          break;
        }
      }
    }
    // Um respiro de 5 ms para não cortar o ataque.
    return first >= buffer.length ? 0 : Math.max(0, first / buffer.sampleRate - 0.005);
  }

  function load(url) {
    if (!context) return Promise.resolve(null);
    if (!sounds.has(url)) {
      const entry = { buffer: null, offset: 0 };
      entry.ready = fetch(url)
        .then((response) => response.arrayBuffer())
        .then((data) => new Promise((resolve, reject) => context.decodeAudioData(data, resolve, reject)))
        .then((buffer) => {
          entry.buffer = buffer;
          entry.offset = soundStart(buffer);
          return entry;
        })
        .catch(() => null);
      sounds.set(url, entry);
    }
    return sounds.get(url).ready;
  }

  function fallback(url, volume) {
    const audio = new Audio(url);
    audio.volume = volume;
    audio.play().catch(() => {});
  }

  function play(url, volume = 1) {
    const entry = sounds.get(url);
    if (!context || !entry?.buffer) {
      // Ainda não decodificado: toca do jeito antigo e deixa pronto para a próxima.
      fallback(url, volume);
      load(url);
      return;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
    const source = context.createBufferSource();
    source.buffer = entry.buffer;
    const gain = context.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(context.destination);
    source.start(0, entry.offset);
  }

  // O navegador só libera o áudio depois de um toque/tecla.
  const unlock = () => context?.state === 'suspended' && context.resume().catch(() => {});
  ['pointerdown', 'keydown', 'touchstart'].forEach((type) => window.addEventListener(type, unlock, { passive: true }));

  PRELOAD.forEach(load);
  window.quantumSfx = { play, load };
}());
