// SCRAPFORGE — audio.js
// WebAudio sound effects, synthesized from scratch — no audio files, no
// network. Every sound is a short oscillator or filtered-noise gesture
// built on a lazily created AudioContext: creating the context is
// deferred until the first user gesture (ensure()), because browsers
// refuse audio before interaction, and every play call is a silent
// no-op when there is no context (headless runs, muted play) instead of
// throwing. Nothing here touches the simulation or the DOM beyond the
// audio graph.
//
// The ten sounds boot.js uses:
//   click, weld clink, beam snap, impact thud, stress creak, coin,
//   alarm, medal fanfare — plus ensure() and setMuted().

export function createSynthAudio() {
  let ctx = null;
  let muted = false;
  let master = null;

  // Build (or resume) the context. Safe to call anywhere: in a browser
  // without audio support, or in Node, it simply stays null and every
  // play call below becomes a no-op.
  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }
    try {
      const AudioCtx = typeof window !== 'undefined'
        ? (window.AudioContext || window.webkitAudioContext)
        : null;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  // One enveloped oscillator voice: a tone that starts at freq, slides
  // to slideTo, and fades out over dur seconds. `delay` staggers notes
  // in a little arpeggio without the caller juggling timers.
  function tone(freq, slideTo, dur, type, volume, delay) {
    if (!ctx || muted || !master) return;
    try {
      const t0 = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo && slideTo !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
      }
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(volume, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch {
      // A torn-down context must never break the game loop.
    }
  }

  // A burst of filtered noise: the crack of a snapping beam and the
  // body of a thud both start here. The buffer is filled fresh per
  // call, so no two bursts sound identical.
  function noiseBurst(dur, cutoff, volume, delay) {
    if (!ctx || muted || !master) return;
    try {
      const t0 = ctx.currentTime + (delay || 0);
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(t0);
    } catch {
      // As above: audio failure is never a game failure.
    }
  }

  function play(method) {
    ensure();
    if (!ctx || muted) return;
    method();
  }

  return {
    ensure,

    setMuted(value) {
      muted = !!value;
    },

    isMuted() {
      return muted;
    },

    // Master output level, 0..1. Clamped so a bad caller cannot blow
    // the gain out; stored on the gain node when one exists.
    setVolume(value) {
      const v = Math.min(1, Math.max(0, Number(value) || 0));
      if (master) master.gain.value = v * 0.5;
      return v;
    },

    // UI tick: a short bright square blip.
    playClick() {
      play(() => tone(660, 520, 0.06, 'square', 0.12, 0));
    },

    // Weld clink: two high metallic pings a few ms apart.
    playWeldClink() {
      play(() => {
        tone(1320, 1180, 0.09, 'sine', 0.2, 0);
        tone(1760, 1560, 0.07, 'sine', 0.12, 0.03);
      });
    },

    // Beam snap: a noise crack over a fast downward saw sweep.
    playBeamSnap() {
      play(() => {
        noiseBurst(0.12, 3200, 0.35, 0);
        tone(320, 55, 0.16, 'sawtooth', 0.2, 0);
      });
    },

    // Impact thud: low sine drop plus a soft noise body.
    playImpactThud() {
      play(() => {
        tone(95, 42, 0.22, 'sine', 0.4, 0);
        noiseBurst(0.14, 500, 0.2, 0);
      });
    },

    // Stress creak: a quiet, slow sawtooth groan that bends down.
    playStressCreak() {
      play(() => tone(150, 105, 0.4, 'sawtooth', 0.07, 0));
    },

    // Coin: the classic two-note "cha-ching" rise.
    playCoin() {
      play(() => {
        tone(880, 880, 0.09, 'sine', 0.2, 0);
        tone(1318, 1318, 0.16, 'sine', 0.2, 0.09);
      });
    },

    // Alarm: three descending square beeps for a refusal or a fail.
    playAlarm() {
      play(() => {
        tone(440, 440, 0.11, 'square', 0.14, 0);
        tone(349, 349, 0.11, 'square', 0.14, 0.13);
        tone(262, 262, 0.18, 'square', 0.14, 0.26);
      });
    },

    // Medal fanfare: a four-note brass-ish rise for gold.
    playMedalFanfare() {
      play(() => {
        const notes = [523, 659, 784, 1047];
        notes.forEach((freq, i) => {
          tone(freq, freq, i === notes.length - 1 ? 0.5 : 0.16, 'triangle', 0.22, i * 0.11);
        });
      });
    },
  };
}
