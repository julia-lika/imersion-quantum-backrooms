// Som em loop sem emenda. O <audio loop> do navegador deixa um pequeno silêncio
// a cada volta (e o mp3 tem frames vazios no começo/fim). Aqui o arquivo é
// decodificado uma vez, os silêncios das pontas são cortados e o fim é misturado
// com o começo (crossfade) dentro do próprio buffer, que toca com loop do Web
// Audio: a volta não tem corte nenhum.
// Mesma interface usada no jogo para Audio: play() (promessa), pause(), paused, volume.
let context = null;
const buffers = new Map();

function audioContext() {
  if (!context) {
    const Context = window.AudioContext || window.webkitAudioContext;
    context = Context ? new Context() : null;
    // Se o navegador ainda não liberou o áudio, libera no primeiro toque/tecla.
    const unlock = () => context?.state === 'suspended' && context.resume().catch(() => {});
    ['pointerdown', 'keydown', 'touchstart'].forEach((type) => window.addEventListener(type, unlock, { passive: true }));
  }
  return context;
}

// Primeiro/último trecho com som de verdade (ignora o silêncio das pontas).
function soundRange(buffer, threshold = 0.004) {
  const step = Math.max(1, Math.round(buffer.sampleRate * 0.01));
  const loud = (index) => {
    for (let c = 0; c < buffer.numberOfChannels; c += 1) {
      const data = buffer.getChannelData(c);
      let peak = 0;
      for (let i = index; i < Math.min(data.length, index + step); i += 1) peak = Math.max(peak, Math.abs(data[i]));
      if (peak > threshold) return true;
    }
    return false;
  };
  let start = 0;
  while (start < buffer.length - step && !loud(start)) start += step;
  let end = buffer.length;
  while (end - step > start && !loud(end - step)) end -= step;
  return { start, end };
}

// Buffer que dá a volta sozinho: o fim já vem misturado com o começo.
export function makeLoopBuffer(ctx, buffer, fadeSeconds = 1.5) {
  const { start, end } = soundRange(buffer);
  const length = end - start;
  const fade = Math.min(Math.round(fadeSeconds * buffer.sampleRate), Math.floor(length / 4));
  const outLength = length - fade;
  const out = ctx.createBuffer(buffer.numberOfChannels, outLength, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const input = buffer.getChannelData(c).subarray(start, end);
    const output = out.getChannelData(c);
    // out[i] = in[fade + i]; nos últimos `fade` samples o fim some e o começo entra.
    output.set(input.subarray(fade, length));
    const tail = outLength - fade;
    for (let j = 0; j < fade; j += 1) {
      const t = (j + 0.5) / fade;
      output[tail + j] = input[fade + tail + j] * Math.sqrt(1 - t) + input[j] * Math.sqrt(t);
    }
  }
  return out;
}

function load(url) {
  if (!buffers.has(url)) {
    const ctx = audioContext();
    buffers.set(url, fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)))
      .then((buffer) => makeLoopBuffer(ctx, buffer)));
  }
  return buffers.get(url);
}

export class SeamlessLoop {
  constructor(url, volume = 1) {
    this.url = url;
    this.wanted = false;
    this.source = null;
    this.gainValue = volume;
    this.fallback = null;
  }

  // Baixa e prepara o som antes da hora de tocar (o primeiro play sai na hora).
  preload() {
    if (audioContext()) load(this.url).catch(() => {});
  }

  get paused() {
    return !this.wanted;
  }

  get volume() {
    return this.gainValue;
  }

  set volume(value) {
    this.gainValue = value;
    if (this.gain) this.gain.gain.value = value;
    if (this.fallback) this.fallback.volume = value;
  }

  async play() {
    this.wanted = true;
    const ctx = audioContext();
    if (!ctx) return this.playFallback();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    let buffer;
    try {
      buffer = await load(this.url);
    } catch {
      return this.playFallback();
    }
    if (!this.wanted || this.source) return undefined;
    this.gain = this.gain || ctx.createGain();
    this.gain.gain.value = this.gainValue;
    this.gain.connect(ctx.destination);
    this.source = ctx.createBufferSource();
    this.source.buffer = buffer;
    this.source.loop = true;
    this.source.connect(this.gain);
    this.source.start();
    return undefined;
  }

  // Sem Web Audio: volta para o <audio loop> comum.
  playFallback() {
    if (!this.fallback) {
      this.fallback = new Audio(this.url);
      this.fallback.loop = true;
    }
    this.fallback.volume = this.gainValue;
    return this.fallback.play();
  }

  pause() {
    this.wanted = false;
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        // já parado
      }
      this.source.disconnect();
      this.source = null;
    }
    this.fallback?.pause();
  }
}
