import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The proof (generate.ts proof mode) holds only for the port it ran against. These hashes make
 * the default tests fail when the port or the shared encoding changes without a new proof; the
 * recheck (npm run cvss:recheck) catches a hash edited by hand.
 */
describe('cvss proof pins the port', () => {
  it('matches the file hashes recorded at the last proof', () => {
    const proof = JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures/cvss4/proof.json'), 'utf8')) as {
      countPerPass: number;
      files: Record<string, string>;
    };
    expect(proof.countPerPass).toBe(15_116_544);
    const pinned = ['core/cvss.ts', 'core/cvss-lookup.ts', 'test/fixtures/cvss4/encoding.ts', 'test/fixtures/cvss4/recheck.ts'];
    expect(Object.keys(proof.files).sort()).toEqual([...pinned].sort());
    for (const rel of pinned) {
      const text = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
      expect(crypto.createHash('sha256').update(text).digest('hex'), rel).toBe(proof.files[rel]);
    }
  });
});
