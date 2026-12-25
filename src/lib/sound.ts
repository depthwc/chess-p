/**
 * Move sounds, synthesized: a short filtered noise burst reads as a piece set
 * down on wood, without shipping audio files.
 */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function knock(ac: AudioContext, at: number, freq: number, gain: number, length = 0.07) {
  const frames = Math.floor(ac.sampleRate * length);
  const buffer = ac.createBuffer(1, frames, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / frames, 4);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 1.4;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
}

function ping(ac: AudioContext, at: number, freq: number, gain: number) {
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + 0.3);
}

export type MoveSound = 'move' | 'capture' | 'castle' | 'check' | 'end';

export function playSound(kind: MoveSound) {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + 0.005;
  switch (kind) {
    case 'move':
      knock(ac, t, 1500, 1.6);
      break;
    case 'capture':
      knock(ac, t, 900, 2.4, 0.09);
      knock(ac, t + 0.045, 1800, 1.0);
      break;
    case 'castle':
      knock(ac, t, 1500, 1.4);
      knock(ac, t + 0.09, 1300, 1.4);
      break;
    case 'check':
      knock(ac, t, 1500, 1.6);
      ping(ac, t + 0.02, 880, 0.08);
      break;
    case 'end':
      ping(ac, t, 660, 0.09);
      ping(ac, t + 0.14, 440, 0.09);
      break;
  }
}
