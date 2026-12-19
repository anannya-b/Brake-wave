// Voice phrases (guide §2). Single source: phrases.json, read by the player (speechSynthesis fallback)
// and by scripts/gen-audio.mjs (Amazon Polly).
import data from './phrases.json';
export type Lang = 'hi' | 'en';
export type PhraseKind = 'advisory' | 'caution' | 'critical' | 'collision';
export const DISTANCES = data.distances as readonly number[];

export const PHRASES: Record<PhraseKind, Record<Lang, string>> = data.phrases;

export const hasDistance = (k: PhraseKind) => k === 'caution' || k === 'critical';
export const clipName = (k: PhraseKind, d: number) => `${k}_${hasDistance(k) ? d : 0}.mp3`;
export const phraseText = (k: PhraseKind, d: number, lang: Lang) => PHRASES[k][lang].replace('{d}', String(d));
