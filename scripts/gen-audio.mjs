#!/usr/bin/env node
// Generates the Brake Wave voice clips with Amazon Polly into web/public/audio/{hi,en}/.
//   cd scripts && npm install && node gen-audio.mjs          (uses your `aws configure` credentials)
// Voice: Kajal (neural, bilingual hi-IN / en-IN). If neural Kajal is unavailable in the region,
// falls back to Aditi (standard, hi-IN / en-IN). Region: AWS_REGION or ap-south-1.
// Total: 2 languages x (advisory + collision + 7 caution + 7 critical) = 32 short clips (well inside the Polly free tier).
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { distances, phrases } = JSON.parse(readFileSync(join(root, 'web/src/drive/phrases.json'), 'utf8'));
const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1';
const polly = new PollyClient({ region });
const force = process.argv.includes('--force');

const LANG = { hi: 'hi-IN', en: 'en-IN' };
const VOICES = [
  { VoiceId: 'Kajal', Engine: 'neural' },
  { VoiceId: 'Aditi', Engine: 'standard' },
];
const hasDistance = (k) => k === 'caution' || k === 'critical';

async function synth(text, lang) {
  let lastErr;
  for (const v of VOICES) {
    try {
      const r = await polly.send(new SynthesizeSpeechCommand({
        Text: text, OutputFormat: 'mp3', SampleRate: v.Engine === 'neural' ? '24000' : '22050',
        LanguageCode: LANG[lang], ...v,
      }));
      return { bytes: Buffer.from(await r.AudioStream.transformToByteArray()), voice: `${v.VoiceId}/${v.Engine}` };
    } catch (e) {
      lastErr = e;
      if (e.name === 'CredentialsProviderError') {
        console.error('\nNo AWS credentials found. Run `aws configure` first (region ap-south-1), then re-run this script.');
        process.exit(1);
      }
      console.warn(`  ${v.VoiceId}/${v.Engine} failed for ${lang}: ${e.name}: ${e.message} — trying next voice`);
    }
  }
  throw lastErr;
}

let n = 0;
for (const lang of ['hi', 'en']) {
  const dir = join(root, 'web/public/audio', lang);
  mkdirSync(dir, { recursive: true });
  for (const [kind, texts] of Object.entries(phrases)) {
    const ds = hasDistance(kind) ? distances : [0];
    for (const d of ds) {
      const file = join(dir, `${kind}_${d}.mp3`);
      const text = texts[lang].replace('{d}', String(d));
      if (!force) { try { readFileSync(file); console.log(`skip ${lang}/${kind}_${d}.mp3 (exists; --force to redo)`); continue; } catch { /* generate */ } }
      const { bytes, voice } = await synth(text, lang);
      writeFileSync(file, bytes);
      n++;
      console.log(`ok   ${lang}/${kind}_${d}.mp3  ${bytes.length} B  [${voice}]  "${text}"`);
    }
  }
}
console.log(`\nDone: ${n} clip(s) written to web/public/audio/. Commit them: git add web/public/audio && git commit -m "Add Polly voice clips"`);
