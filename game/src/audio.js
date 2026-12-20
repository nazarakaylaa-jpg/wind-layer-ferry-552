// audio.js — procedural WebAudio: engine hum, wind rush, ring chime,
// shear/stall warning beeps and a landing thump. No audio files, and
// nothing starts until the player interacts (browser autoplay rules).

let context = null;
let engineOsc = null;
let engineGain = null;
let windSource = null;
let windGain = null;
let warningTimer = 0;

export function ensureAudio() {
  if (context) {
    if (context.state === 'suspended') context.resume();
    return context;
  }
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  context = new AudioCtor();

  engineOsc = context.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 72;
  const engineFilter = context.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 420;
  engineGain = context.createGain();
  engineGain.gain.value = 0;
  engineOsc.connect(engineFilter).connect(engineGain).connect(context.destination);
  engineOsc.start();

  const noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = noiseBuffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < samples.length; i++) {
    const white = Math.random() * 2 - 1;
    last = last * 0.72 + white * 0.28;
    samples[i] = last * 1.6;
  }
  windSource = context.createBufferSource();
  windSource.buffer = noiseBuffer;
  windSource.loop = true;
  const windFilter = context.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.value = 640;
  windGain = context.createGain();
  windGain.gain.value = 0;
  windSource.connect(windFilter).connect(windGain).connect(context.destination);
  windSource.start();
  return context;
}

export function updateFlightAudio(flight, dtSec) {
  if (!context) return;
  const now = context.currentTime;
  const flying = flight && !flight.finished;
  engineOsc.frequency.setTargetAtTime(58 + (flying ? flight.throttle * 88 : 0), now, 0.08);
  engineGain.gain.setTargetAtTime(flying ? 0.028 + flight.throttle * 0.05 : 0, now, 0.1);
  windGain.gain.setTargetAtTime(
    flying ? Math.min(0.11, Math.max(0, (flight.speedKt - 60) / 1500)) : 0, now, 0.12,
  );
  warningTimer -= dtSec;
  if (flying && (flight.stallWarning || flight.shearWarning) && warningTimer <= 0) {
    beep(flight.stallWarning ? 880 : 620, 0.11, 0.05);
    warningTimer = 0.55;
  }
}

function beep(frequency, seconds, volume) {
  if (!context) return;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(volume, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + seconds);
  osc.connect(gain).connect(context.destination);
  osc.start();
  osc.stop(context.currentTime + seconds + 0.02);
}

export function playRingChime() {
  beep(1046, 0.16, 0.06);
  setTimeout(() => beep(1568, 0.22, 0.05), 90);
}

export function playLandingThump(hard) {
  if (!context) return;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(hard ? 64 : 92, context.currentTime);
  osc.frequency.exponentialRampToValueAtTime(38, context.currentTime + 0.32);
  gain.gain.setValueAtTime(hard ? 0.22 : 0.12, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.36);
  osc.connect(gain).connect(context.destination);
  osc.start();
  osc.stop(context.currentTime + 0.4);
  if (!hard) setTimeout(() => beep(784, 0.2, 0.05), 160);
}
