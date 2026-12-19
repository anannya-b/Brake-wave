// Voice phrases (guide §2). Shared by the player (speechSynthesis fallback) and scripts/gen-audio.mjs (Polly).
export type Lang = 'hi' | 'en';
export type PhraseKind = 'advisory' | 'caution' | 'critical' | 'collision';
export const DISTANCES = [2000, 1500, 1000, 800, 600, 400, 200] as const;

export const PHRASES: Record<PhraseKind, Record<Lang, string>> = {
  advisory: { hi: 'आगे ट्रैफ़िक धीमा हो सकता है।', en: 'Traffic may be slowing ahead.' },
  caution: { hi: 'सावधान। आगे {d} मीटर पर वाहन धीमे हैं। गति कम करें।', en: 'Caution. Vehicles slowing {d} metres ahead. Reduce speed.' },
  critical: { hi: 'खतरा। आगे {d} मीटर पर अचानक ब्रेक। तुरंत धीमे करें।', en: 'Danger. Emergency braking {d} metres ahead. Slow down now.' },
  collision: { hi: 'आगे टक्कर हुई है। लेन में न रुकें। गति कम करें।', en: 'Collision ahead. Do not stop in the lane. Reduce speed.' },
};

export const hasDistance = (k: PhraseKind) => k === 'caution' || k === 'critical';
export const clipName = (k: PhraseKind, d: number) => `${k}_${hasDistance(k) ? d : 0}.mp3`;
export const phraseText = (k: PhraseKind, d: number, lang: Lang) => PHRASES[k][lang].replace('{d}', String(d));
