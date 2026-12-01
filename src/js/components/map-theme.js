// Troca o visual da cena entre os mapas do modo solo (js/map-themes.js): chão,
// teto, luzes, céu e quais objetos aparecem. Fica na própria a-scene; o
// phase-zero muda `name` a cada andar (o lobby e o cooperativo são sempre Backrooms).
// As paredes e a água são do quantum-map (atributo `theme`).
import { mapTheme } from '../map-themes.js?v=20261201-poolmap1';

AFRAME.registerComponent('map-theme', {
  schema: {
    name: { type: 'string', default: 'backrooms' },
  },

  update(oldData) {
    if (oldData.name === this.data.name) return;
    const theme = mapTheme(this.data.name);
    const $ = (selector) => this.el.querySelector(selector);
    window.quantumPlayer = window.quantumPlayer || {};
    window.quantumPlayer.mapTheme = theme.id;

    const floor = $('#backrooms-floor');
    floor?.setAttribute('material', theme.floor);
    $('#backrooms-ceiling')?.setAttribute('backrooms-wall', { texture: theme.ceiling.texture, repeat: theme.ceiling.repeat });
    $('#ambient-light')?.setAttribute('light', { color: theme.ambient.color, intensity: theme.ambient.intensity });
    $('#hemisphere-light')?.setAttribute('light', {
      color: theme.hemisphere.color, groundColor: theme.hemisphere.groundColor, intensity: theme.hemisphere.intensity,
    });
    const fixtures = $('[fixture-lights]');
    fixtures?.querySelectorAll('[light]').forEach((light) => light.setAttribute('light', 'color', theme.fixtureColor));
    $('a-sky')?.setAttribute('color', theme.skyColor);
    this.el.setAttribute('background', 'color', theme.skyColor);

    // Móveis do Level 0 (pack Vol. 2 e PSX) não combinam com azulejo: some tudo e
    // entram os objetos do pool-props.
    $('#backrooms-props')?.components['scatter-props']?.scatter();
    this.el.setAttribute('data-map-theme', theme.id);
  },
});
