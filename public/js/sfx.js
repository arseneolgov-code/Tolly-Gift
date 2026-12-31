/* Tolly Gift — звуки открытия кейсов (Web Audio API) */
(function () {
  let ctx = null;

  function init() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, dur, type, vol, delay) {
    type = type || 'sine';
    vol = vol == null ? 0.15 : vol;
    delay = delay || 0;
    const c = init();
    if (!c) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = vol;
    o.connect(g);
    g.connect(c.destination);
    const t = c.currentTime + delay;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function noise(dur, vol) {
    dur = dur || 0.15;
    vol = vol == null ? 0.12 : vol;
    const c = init();
    if (!c) return;
    const bufSize = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, bufSize, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const g = c.createGain();
    g.gain.value = vol;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1200;
    src.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    src.start();
  }

  window.TollySFX = {
    init: init,
    tick: function () {
      tone(1000 + Math.random() * 300, 0.03, 'square', 0.06);
    },
    open: function () {
      noise(0.25, 0.18);
      tone(220, 0.25, 'sawtooth', 0.08);
    },
    win: function () {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        tone(f, 0.35, 'triangle', 0.14, i * 0.08);
      });
    },
    rare: function () {
      tone(80, 0.9, 'sawtooth', 0.22);
      tone(55, 1.1, 'sine', 0.25);
      [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach(function (f, i) {
        tone(f, 0.45, 'triangle', 0.16, 0.12 + i * 0.07);
      });
      noise(0.6, 0.15);
    },
    lose: function () {
      tone(220, 0.3, 'sawtooth', 0.05);
      setTimeout(function () { tone(150, 0.4, 'sawtooth', 0.05); }, 200);
    }
  };

  document.addEventListener('pointerdown', function () { init(); }, { once: true });
})();
