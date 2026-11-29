// SCRAPFORGE — audio.js
// Every sound is synthesized live with WebAudio: no audio assets, no
// network, nothing to download. The context is created lazily on the
// first user gesture (browsers refuse audio before interaction) and each
// effect is a short envelope over an oscillator or filtered noise burst.
// The game layer only ever calls the named play* effects below.

const MASTER_LEVEL = 0.22;
const SILENCE_FLOOR = 0.001;
const LOWEST_FREQ = 20;

// One shared arpeggio for both fanfares; the master version replays it
// an octave lower-ish as a tail chord. Keeping the notes in one place
// keeps the two fanfares in tune with each other.
const FANFARE_NOTES = [523, 659, 784, 1047];
const FANFARE_STEP_MS = 110;

export function createSynthAudio() {
  const synth = {
    ctx: null,
    master: null,
    muted: false,

    // Lazily build (or resume) the audio context. Returns false when
    // the browser offers no WebAudio at all — callers treat that as
    // "silent", never as an error.
    ensure() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return true;
      }
      try {
        const AudioCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtor) return false;
        this.ctx = new AudioCtor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : MASTER_LEVEL;
        this.master.connect(this.ctx.destination);
        return true;
      } catch {
        return false;
      }
    },

    setMuted(muted) {
      this.muted = muted;
      if (this.master) this.master.gain.value = muted ? 0 : MASTER_LEVEL;
    },

    // A single oscillator blip with an exponential decay envelope.
    // slideTo (optional) glides the pitch down/up across the note.
    tone(freq, dur, type = 'sine', vol = 0.5, slideTo = null) {
      if (!this.ensure()) return;
      const startAt = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const envelope = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startAt);
      if (slideTo !== null) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(LOWEST_FREQ, slideTo),
          startAt + dur,
        );
      }
      envelope.gain.setValueAtTime(vol, startAt);
      envelope.gain.exponentialRampToValueAtTime(SILENCE_FLOOR, startAt + dur);
      osc.connect(envelope);
      envelope.connect(this.master);
      osc.start(startAt);
      osc.stop(startAt + dur + 0.02);
    },

    // A decaying burst of white noise through a lowpass filter — the
    // raw material for snaps, thuds and impacts.
    noise(dur, vol = 0.4, freq = 800) {
      if (!this.ensure()) return;
      const startAt = this.ctx.currentTime;
      const frameCount = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
      const buffer = this.ctx.createBuffer(1, frameCount, this.ctx.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < frameCount; i++) {
        samples[i] = (Math.random() * 2 - 1) * (1 - i / frameCount);
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = freq;
      const envelope = this.ctx.createGain();
      envelope.gain.setValueAtTime(vol, startAt);
      envelope.gain.exponentialRampToValueAtTime(SILENCE_FLOOR, startAt + dur);
      source.connect(filter);
      filter.connect(envelope);
      envelope.connect(this.master);
      source.start(startAt);
    },

    // -- Named effects: the only calls the game layer makes. ----------

    playWeldClink() {
      this.tone(1180, 0.07, 'triangle', 0.5);
      this.tone(1760, 0.05, 'square', 0.18, 1400);
    },

    playBeamSnap() {
      this.noise(0.12, 0.5, 2400);
      this.tone(220, 0.1, 'sawtooth', 0.3, 70);
    },

    playImpactThud() {
      this.tone(90, 0.16, 'sine', 0.6, 45);
      this.noise(0.08, 0.25, 300);
    },

    playClick() {
      this.tone(880, 0.04, 'square', 0.2);
    },

    playCoin() {
      this.tone(1320, 0.09, 'sine', 0.4);
      this.tone(1760, 0.14, 'sine', 0.4);
    },

    playMedalFanfare() {
      FANFARE_NOTES.forEach((note, i) => {
        setTimeout(() => this.tone(note, 0.22, 'triangle', 0.45), i * FANFARE_STEP_MS);
      });
    },

    playMasterFanfare() {
      this.playMedalFanfare();
      setTimeout(() => {
        for (const note of FANFARE_NOTES) {
          this.tone(note, 0.5, 'triangle', 0.3);
        }
      }, 480);
    },

    playStressCreak() {
      this.tone(120, 0.12, 'sawtooth', 0.12, 90);
    },

    playAlarm() {
      this.tone(660, 0.18, 'square', 0.25, 440);
    },
  };
  return synth;
}
