// Audio: pre-generated Amazon Polly clips (public/audio/{hi,en}/{kind}_{d}.mp3), chime + urgent tone from Web Audio.
// If a clip is missing (scripts/gen-audio.mjs not run yet) we fall back to the browser's speechSynthesis.
import { PHRASES, phraseText, clipName, type Lang, type PhraseKind } from './phrases';

let ctx: AudioContext | null = null;
const missing = new Set<string>();

/** Call from a user tap (Start button) so iOS/Chrome allow audio later. */
export function unlockAudio() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!ctx && AC) ctx = new AC();
    void ctx?.resume();
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
  } catch { /* ignore */ }
}

function tone(freqs: number[], durMs: number, gap = 60, type: OscillatorType = 'sine', vol = 0.25) {
  if (!ctx) return Promise.resolve();
  const c = ctx;
  let t = c.currentTime + 0.02;
  for (const f of freqs) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.linearRampToValueAtTime(0, t + durMs / 1000);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + durMs / 1000 + 0.02);
    t += (durMs + gap) / 1000;
  }
  return new Promise<void>((r) => setTimeout(r, (t - c.currentTime) * 1000));
}

export const chime = () => tone([880, 1320], 160, 40, 'sine', 0.2);
export const urgentTone = () => tone([960, 640, 960, 640], 140, 30, 'square', 0.18);

function speak(text: string, lang: Lang): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').startsWith(u.lang)) ??
      window.speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang));
    if (voice) u.voice = voice;
    u.rate = 1.05;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
    setTimeout(resolve, 8000);
  });
}

function playFile(url: string): Promise<boolean> {
  if (missing.has(url)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const a = new Audio(url);
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; if (!ok) missing.add(url); resolve(ok); } };
    a.onended = () => finish(true);
    a.onerror = () => finish(false);
    a.play().catch(() => finish(false));
    setTimeout(() => finish(true), 9000);
  });
}

export async function playPhrase(kind: PhraseKind, distanceM: number, lang: Lang): Promise<'clip' | 'tts'> {
  const url = `/audio/${lang}/${clipName(kind, distanceM)}`;
  if (await playFile(url)) return 'clip';
  await speak(phraseText(kind, distanceM, lang), lang);
  return 'tts';
}

export { PHRASES };
