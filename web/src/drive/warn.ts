// Warning engine (SPEC §8c): on-device "am I behind it?" filter + announcement bucket logic. Pure.
import { YEW, bucketFor, qualify, type Me, type QualifyResult, type Road } from '../road/road';
import type { HzMsg } from '../sentinel/types';
import type { PhraseKind } from './phrases';

export type AlertLevel = 'banner' | 'amber' | 'red';
export interface Announcement { hazardId: string; bucket: number; phrase: PhraseKind; level: AlertLevel; repeat: boolean; state: HzMsg['state'] }
export interface Evaluation { hz: HzMsg; q: QualifyResult; announce: Announcement | null; ackWarn: boolean }

export function phraseFor(hz: HzMsg): { phrase: PhraseKind; level: AlertLevel; repeat: boolean } {
  if (hz.kind === 'COLLISION') return { phrase: 'collision', level: 'red', repeat: true };
  if (hz.state === 'CRITICAL') return { phrase: 'critical', level: 'red', repeat: true };
  if (hz.state === 'CAUTION') return { phrase: 'caution', level: 'amber', repeat: false };
  return { phrase: 'advisory', level: 'banner', repeat: false };
}

export class WarnEngine {
  private announced = new Set<string>();
  private acked = new Set<string>();
  constructor(private road: Road = YEW) {}

  evaluate(hz: HzMsg, me: Me, now: number): Evaluation {
    const q = qualify(this.road, hz, me, now);
    if (!q.ok) return { hz, q, announce: null, ackWarn: false };
    const ackWarn = !this.acked.has(hz.hazardId);
    if (ackWarn) this.acked.add(hz.hazardId);
    const bucket = bucketFor(q.gapM);
    let announce: Announcement | null = null;
    if (bucket !== null) {
      const p = phraseFor(hz);
      const key = `${hz.hazardId}|${bucket}|${p.phrase}`; // once per bucket per hazard (re-announce if it escalates)
      if (!this.announced.has(key)) {
        this.announced.add(key);
        announce = { hazardId: hz.hazardId, bucket, state: hz.state, ...p };
      }
    }
    return { hz, q, announce, ackWarn };
  }

  reset() { this.announced.clear(); this.acked.clear(); }
}
