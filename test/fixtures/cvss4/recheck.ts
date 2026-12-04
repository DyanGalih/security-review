// Rechecks the CVSS 4.0 port against the committed proof without FIRST's code: enumerates the
// effective space in both encodings with the port only and compares each digest with proof.json.
// Run before committing any change to core/cvss.ts or core/cvss-lookup.ts: npm run cvss:recheck

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scoreCvss4 } from '../../../core/cvss.js';
import { EFFECTIVE_COUNT, EFFECTIVE_VALUES, effectiveAt, pass1Pairs, pass2Pairs, toVector, digestLine } from './encoding.js';

const LITERAL_COUNT = 15_116_544;
const here = path.dirname(fileURLToPath(import.meta.url));
const proof = JSON.parse(fs.readFileSync(path.join(here, 'proof.json'), 'utf8')) as { countPerPass: number; digest: string };

const product = Object.values(EFFECTIVE_VALUES).reduce((n, values) => n * values.length, 1);
if (product !== LITERAL_COUNT || EFFECTIVE_COUNT !== LITERAL_COUNT || proof.countPerPass !== LITERAL_COUNT) {
  console.error('cvss recheck: enumeration count does not match the proof');
  process.exit(1);
}

let failed = false;
for (const [label, encode] of [['pass 1', pass1Pairs], ['pass 2', pass2Pairs]] as const) {
  const digest = crypto.createHash('sha256');
  let count = 0;
  for (let i = 0; i < EFFECTIVE_COUNT; i++) {
    const r = scoreCvss4(toVector(encode(effectiveAt(i))));
    digest.update(digestLine(r.score, r.macroVector));
    count++;
  }
  const value = digest.digest('hex');
  const ok = count === LITERAL_COUNT && value === proof.digest;
  console.log(`cvss recheck ${label}: ${count} vectors, ${ok ? 'matches the proof' : 'DOES NOT match the proof'}`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
