// js/sound.js — Lightweight Web Audio API synthesized Millionaire feedback

import { getSettings } from './store.js';

let audioCtx = null;

function getCtx() {
  if (!getSettings().soundEnabled) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, duration, type = 'sine', startOffset = 0, gainVal = 0.08) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(gainVal, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration);
}

export function playCorrectSound() {
  playTone(523.25, 0.14, 'triangle', 0, 0.09);     // C5
  playTone(659.25, 0.14, 'triangle', 0.1, 0.09);   // E5
  playTone(783.99, 0.28, 'triangle', 0.2, 0.1);    // G5
}

export function playWrongSound() {
  playTone(220, 0.18, 'sawtooth', 0, 0.06);
  playTone(174.61, 0.26, 'sawtooth', 0.12, 0.06);
}
