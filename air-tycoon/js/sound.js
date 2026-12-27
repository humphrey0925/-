// 以 WebAudio 合成的音效，不需音檔。
(function () {
  let ac, eng, gain, filt, hum, humG, on = true; try { on = localStorage.getItem('skyway-mute') !== '1'; } catch { }
  const init = () => { if (ac) { if (ac.state === 'suspended') ac.resume().catch(() => { }); return; } const C = window.AudioContext || window.webkitAudioContext; if (!C) return; ac = new C(); const b = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate), d = b.getChannelData(0); let l = 0; for (let i = 0; i < d.length; i++) { l = (l + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.4; } eng = ac.createBufferSource(); eng.buffer = b; eng.loop = true; filt = ac.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 500; gain = ac.createGain(); gain.gain.value = 0; eng.connect(filt).connect(gain).connect(ac.destination); eng.start(); hum = ac.createOscillator(); hum.type = 'triangle'; hum.frequency.value = 92; humG = ac.createGain(); humG.gain.value = 0; hum.connect(humG).connect(ac.destination); hum.start(); };
  addEventListener('pointerdown', () => { if (on) init(); }, { passive: true });
  const tone = (f, t = .12, v = .12, type = 'sine', at = 0) => { if (!ac || !on) return; const o = ac.createOscillator(), g = ac.createGain(), s = ac.currentTime + at; o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(v, s + .01); g.gain.exponentialRampToValueAtTime(.0001, s + t); o.connect(g).connect(ac.destination); o.start(s); o.stop(s + t + .02); };
  window.SOUND = {
    get on() { return on; }, toggle() { on = !on; try { localStorage.setItem('skyway-mute', on ? '0' : '1'); } catch { } if (on) init(); else this.engine(0); },
    engine(v, f = 500) { if (!ac) return; const t = ac.currentTime; gain.gain.setTargetAtTime(on ? v : 0, t, .25); filt.frequency.setTargetAtTime(f, t, .25); humG.gain.setTargetAtTime(on ? v * .05 : 0, t, .3); hum.frequency.setTargetAtTime(60 + f * .09, t, .3); },
    tap() { tone(620, .05, .04); }, cash() { [660, 880, 1320].forEach((f, i) => tone(f, .22, .08, 'sine', i * .07)); }, alert() { [784, 587].forEach((f, i) => tone(f, .35, .1, 'sine', i * .2)); }, call(n) { tone(n > 40 ? 520 : 760, .1, .1, 'square'); },
    touch(v) { if (!ac || !on) return; const s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter(); s.buffer = eng.buffer; f.type = 'bandpass'; f.frequency.value = 1900; g.gain.setValueAtTime(.9, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + .5); s.playbackRate.value = 3; s.connect(f).connect(g).connect(ac.destination); s.start(); s.stop(ac.currentTime + .6); tone(70, .3, Math.min(.4, .08 * v)); },
  };
  document.addEventListener('visibilitychange', () => { if (ac) document.hidden ? ac.suspend() : ac.resume().catch(() => { }); });
})();
