import { describe, expect, it } from 'vitest';
import { BUCKETS } from '../road/road';
import { DISTANCES, PHRASES, clipName, phraseText } from './phrases';

describe('phrases', () => {
  it('clip distances match the warning-engine buckets (so every announced clip exists)', () => {
    expect([...DISTANCES]).toEqual([...BUCKETS]);
  });
  it('builds clip names and fills distances', () => {
    expect(clipName('critical', 400)).toBe('critical_400.mp3');
    expect(clipName('advisory', 400)).toBe('advisory_0.mp3');
    expect(phraseText('caution', 800, 'en')).toBe('Caution. Vehicles slowing 800 metres ahead. Reduce speed.');
    expect(PHRASES.collision.hi).toContain('टक्कर');
  });
});
