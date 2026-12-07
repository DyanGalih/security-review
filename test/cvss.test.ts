import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  scoreCvss4,
  parseCvss4,
  cvss4Rating,
  selectMaxVector,
  finishScore,
  effectiveMetrics,
  CvssVectorError,
  CvssInternalError,
} from '../core/cvss.js';
import { CVSS4_METRICS, CVSS4_BASE_METRICS, MACRO_SCORES, MAX_COMPOSED } from '../core/cvss-lookup.js';
import { BASE_ONLY_COUNT, baseOnlyPairs, toVector } from './fixtures/cvss4/encoding.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N';

/** Returns the thrown error, failing the test when nothing is thrown. */
function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected an error');
}

describe('cvss: strict vector syntax', () => {
  it('rejects a vector missing a Base metric, or with no metrics', () => {
    const e1 = thrown(() => parseCvss4('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N'));
    expect(e1).toBeInstanceOf(CvssVectorError);
    expect(e1.message).toContain('missing mandatory metric SA');
    expect(thrown(() => parseCvss4('CVSS:4.0')).message).toContain('missing mandatory metric AV');
  });

  it('rejects metrics out of order or repeated', () => {
    for (const v of [
      'CVSS:4.0/AC:L/AV:N/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N',
      `${BASE}/MAV:L/E:A`,
      `${BASE}/E:A/E:P`,
    ]) {
      expect(thrown(() => parseCvss4(v))).toBeInstanceOf(CvssVectorError);
    }
    expect(thrown(() => parseCvss4(`${BASE}/E:A/E:P`)).message).toContain('out of order or repeated');
  });

  it('rejects an unknown value by its metric name', () => {
    const e = thrown(() => parseCvss4(BASE.replace('AV:N', 'AV:X')));
    expect(e.message).toContain('invalid value for AV');
  });

  it('rejects unknown metrics, including object prototype names', () => {
    for (const seg of ['av:n', '__proto__:X', 'constructor:X']) {
      const e = thrown(() => parseCvss4(`${BASE}/${seg}`));
      expect(e).toBeInstanceOf(CvssVectorError);
      expect(e.message).toContain('unknown metric');
    }
  });

  it('rejects malformed segments', () => {
    for (const v of [BASE.replace('AV:N', 'AV:N:junk'), BASE.replace('/AC:L', '//AC:L'), `${BASE}/`, `${BASE}/E`]) {
      expect(thrown(() => parseCvss4(v)).message).toContain('malformed segment');
    }
  });

  it('rejects oversized or non-printable input before reading metrics', () => {
    expect(thrown(() => parseCvss4(`${BASE}/${'S:P/'.repeat(70)}`)).message).toContain('too long');
    expect(thrown(() => parseCvss4(`${BASE}\x1b`)).message).toContain('not printable ASCII');
    expect(thrown(() => parseCvss4(`${BASE} `)).message).toContain('not printable ASCII');
  });

  it('rejects a wrong prefix', () => {
    for (const p of ['CVSS:4.01', 'CVSS:3.1']) {
      expect(thrown(() => parseCvss4(BASE.replace('CVSS:4.0', p))).message).toContain('must start with CVSS:4.0');
    }
  });
});

describe('cvss: errors never repeat the input', () => {
  it('names the index of a printable unknown key without repeating it', () => {
    const e = thrown(() => parseCvss4('CVSS:4.0/AV:N/XX:Y'));
    expect(e.message).toContain('segment 3');
    expect(e.message).not.toContain('XX');
  });

  it('reports an escape sequence as a whole-input fault without repeating it', () => {
    const e = thrown(() => parseCvss4('CVSS:4.0/AV:N/\x1b[31mXX:Y'));
    expect(e.message).not.toContain('\x1b');
    expect(e.message).not.toContain('XX');
    expect(e.message).not.toMatch(/segment \d/);
  });

  it('never repeats any part of an invalid vector', () => {
    for (const v of ['CVSS:4.0/AV:N/AC:Q', 'CVSS:4.0/__proto__:X', 'CVSS:9.9/AV:N', 'CVSS:4.0/AV:Zz:Zz']) {
      const e = thrown(() => parseCvss4(v));
      expect(e.message).not.toMatch(/Q|__proto__|9\.9|Zz/);
    }
  });
});

describe('cvss: scores match the reference', () => {
  it('scores a table vector', () => {
    const r = scoreCvss4('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H');
    expect(r.score).toBe(10);
    expect(r.macroVector).toBe('000100');
  });

  it('scores interpolated vectors', () => {
    expect(scoreCvss4(BASE).score).toBe(9.3);
    expect(scoreCvss4(`${BASE}/E:U`).score).toBe(8.1);
    expect(scoreCvss4(`${BASE}/CR:L/IR:L/AR:L`).score).toBe(8.9);
  });

  it('scores zero when every effective impact is N, unless a modified impact restores one', () => {
    const none = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N';
    expect(scoreCvss4(none).score).toBe(0);
    expect(scoreCvss4(`${none}/MVC:H`).score).toBe(8.7);
  });

  it('uses a modified metric in place of its Base metric', () => {
    expect(scoreCvss4(`${BASE}/MAV:L`).score).toBe(scoreCvss4(BASE.replace('AV:N', 'AV:L')).score);
  });

  it('scores explicit X like an absent metric', () => {
    expect(scoreCvss4(`${BASE}/E:X/CR:X`).score).toBe(scoreCvss4(BASE).score);
  });

  it('resolves effective values in one place', () => {
    const eff = effectiveMetrics(parseCvss4(`${BASE}/E:X/CR:X/MAV:L/MSI:S`));
    expect(eff.E).toBe('A');
    expect(eff.CR).toBe('H');
    expect(eff.IR).toBe('H');
    expect(eff.AV).toBe('L');
    expect(eff.SI).toBe('S');
    expect(eff.MSI).toBe('S');
    expect(eff.MSA).toBe('X');
  });
});

describe('cvss: guarded steps', () => {
  it('throws when no candidate maximal vector qualifies', () => {
    // The most severe value of every metric: no vector exceeds it.
    const top = new Map([
      ['AV', 'N'], ['PR', 'N'], ['UI', 'N'], ['AC', 'L'], ['AT', 'N'], ['VC', 'H'], ['VI', 'H'], ['VA', 'H'],
      ['SC', 'H'], ['SI', 'S'], ['SA', 'S'], ['CR', 'H'], ['IR', 'H'], ['AR', 'H'],
    ]);
    // The same with AV:P, which a vector with AV:N exceeds.
    const lowered = new Map(top);
    lowered.set('AV', 'P');
    const vector = effectiveMetrics(parseCvss4(BASE));
    expect(() => selectMaxVector(vector, [lowered])).toThrow(CvssInternalError);
    expect(() => selectMaxVector(vector, [lowered, lowered])).toThrow('no qualifying maximal vector');
    expect(selectMaxVector(vector, [lowered, top]).AV).toBe(0);
  });

  it('throws on a non-finite score', () => {
    for (const v of [NaN, Infinity, -Infinity]) {
      expect(() => finishScore(v)).toThrow(CvssInternalError);
    }
    expect(finishScore(10.04)).toBe(10);
    expect(finishScore(-1)).toBe(0);
  });

  it('wires both guards into the scorer', () => {
    const src = fs.readFileSync(path.join(root, 'core/cvss.ts'), 'utf8');
    for (const name of ['finishScore', 'selectMaxVector']) {
      const calls = src.match(new RegExp(`(?<!function )\\b${name}\\(`, 'g')) ?? [];
      expect(calls.length, name).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('cvss: rating, nomenclature, canonical vector', () => {
  it('rates the threshold scores', () => {
    expect([0, 0.1, 3.9, 4, 6.9, 7, 8.9, 9, 10].map(cvss4Rating)).toEqual([
      'None', 'Low', 'Low', 'Medium', 'Medium', 'High', 'High', 'Critical', 'Critical',
    ]);
  });

  it('names the metric groups in use', () => {
    expect(scoreCvss4(BASE).nomenclature).toBe('CVSS-B');
    expect(scoreCvss4(`${BASE}/E:P`).nomenclature).toBe('CVSS-BT');
    expect(scoreCvss4(`${BASE}/CR:L`).nomenclature).toBe('CVSS-BE');
    expect(scoreCvss4(`${BASE}/E:P/MAV:L`).nomenclature).toBe('CVSS-BTE');
  });

  it('ignores X and Supplemental metrics for the nomenclature and score', () => {
    const r = scoreCvss4(`${BASE}/E:X/S:P/U:Red`);
    expect(r.nomenclature).toBe('CVSS-B');
    expect(r.score).toBe(scoreCvss4(BASE).score);
  });

  it('rebuilds a canonical vector', () => {
    expect(scoreCvss4(`${BASE}/E:X/S:P`).vector).toBe(`${BASE}/S:P`);
  });
});

describe('cvss: tables and purity', () => {
  it('has every MacroVector and every metric', () => {
    expect(MACRO_SCORES.size).toBe(270);
    expect(CVSS4_METRICS.size).toBe(32);
  });

  it('imports only its lookup table, which imports nothing, and touches no host facilities', () => {
    const scorer = fs.readFileSync(path.join(root, 'core/cvss.ts'), 'utf8');
    const lookup = fs.readFileSync(path.join(root, 'core/cvss-lookup.ts'), 'utf8');
    const imports = (src: string) => [...src.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(imports(scorer)).toEqual(['./cvss-lookup.js']);
    expect(imports(lookup)).toEqual([]);
    for (const src of [scorer, lookup]) {
      for (const token of ['process', 'globalThis', 'require(', 'import(', 'eval', 'Function(', 'fetch']) {
        expect(src.includes(token), token).toBe(false);
      }
    }
  });

  it('is not exported from the library entry', () => {
    expect(fs.readFileSync(path.join(root, 'core/index.ts'), 'utf8')).not.toMatch(/cvss/i);
  });
});

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.join(root, 'test/fixtures/cvss4', name), 'utf8'));

describe('cvss: reference fixtures', () => {
  it('matches every Base-only vector, enumerated here, in order', () => {
    const data = fixture('base-only.json') as { count: number; scores: string };
    expect(data.count).toBe(BASE_ONLY_COUNT);
    expect(data.scores.length).toBe(BASE_ONLY_COUNT * 5);
    const keys = [...MACRO_SCORES.keys()].sort();
    expect(keys).toHaveLength(270);
    const mismatches: string[] = [];
    for (let i = 0; i < BASE_ONLY_COUNT; i++) {
      const vector = toVector(baseOnlyPairs(i));
      const expectedScore = parseInt(data.scores.slice(i * 5, i * 5 + 2), 16) / 10;
      const expectedMacro = keys[parseInt(data.scores.slice(i * 5 + 2, i * 5 + 5), 16)];
      const r = scoreCvss4(vector);
      if (r.score !== expectedScore || r.macroVector !== expectedMacro) {
        mismatches.push(`${vector}: ${r.score} ${r.macroVector}, reference ${expectedScore} ${expectedMacro}`);
      }
      expect(r.rating).toBe(cvss4Rating(r.score));
    }
    expect(mismatches.slice(0, 5), `${mismatches.length} mismatches`).toEqual([]);
  }, 120_000);

  it('matches every stratified vector', () => {
    const data = fixture('stratified.json') as { count: number; vectors: [string, number, string][] };
    expect(data.vectors).toHaveLength(data.count);
    const mismatches = data.vectors
      .map(([vector, score, macro]) => ({ vector, score, macro, r: scoreCvss4(vector) }))
      .filter(({ score, macro, r }) => r.score !== score || r.macroVector !== macro)
      .map(({ vector, score, macro, r }) => `${vector}: ${r.score} ${r.macroVector}, reference ${score} ${macro}`);
    expect(mismatches.slice(0, 5), `${mismatches.length} mismatches`).toEqual([]);
  });

  it('reaches every interaction the stratified set claims', () => {
    const data = fixture('stratified.json') as { vectors: [string, number, string][] };
    const parsed = data.vectors.map(([vector]) => parseCvss4(vector));
    const has = (m: ReadonlyMap<string, string>, name: string) => m.has(name) && m.get(name) !== 'X';

    const combos = new Set(
      parsed
        .filter((m) => ['E', 'CR', 'IR', 'AR'].every((n) => has(m, n)))
        .map((m) => ['E', 'CR', 'IR', 'AR', 'VC', 'VI', 'VA'].map((n) => m.get(n)).join('/'))
    );
    expect(combos.size).toBe(2187);

    for (const base of CVSS4_BASE_METRICS) {
      for (const value of (CVSS4_METRICS.get(`M${base}`) ?? []).filter((v) => v !== 'X')) {
        const found = parsed.some((m) => m.get(`M${base}`) === value && m.get(base) !== value);
        expect(found, `M${base}:${value} over a differing ${base}`).toBe(true);
      }
    }
    expect(parsed.some((m) => m.get('MSI') === 'S')).toBe(true);
    expect(parsed.some((m) => m.get('MSA') === 'S')).toBe(true);
    for (const name of ['S', 'AU', 'R', 'V', 'RE', 'U']) {
      for (const value of (CVSS4_METRICS.get(name) ?? []).filter((v) => v !== 'X')) {
        expect(parsed.some((m) => m.get(name) === value), `${name}:${value}`).toBe(true);
      }
    }

    // Every candidate maximal vector of every MacroVector appears as a vector's effective values.
    const effective = new Set(
      parsed.map((m) => {
        const e = effectiveMetrics(m);
        return ['AV', 'PR', 'UI', 'AC', 'AT', 'VC', 'VI', 'VA', 'CR', 'IR', 'AR', 'SC', 'SI', 'SA', 'E'].map((n) => `${n}:${e[n as keyof typeof e]}`).join('/');
      })
    );
    const eq = (map: ReadonlyMap<number, readonly string[]>, d: string) => map.get(Number(d)) ?? [];
    for (const mv of MACRO_SCORES.keys()) {
      const eq3 = MAX_COMPOSED.eq3.get(Number(mv[2]));
      for (const a of eq(MAX_COMPOSED.eq1, mv[0]))
        for (const b of eq(MAX_COMPOSED.eq2, mv[1]))
          for (const c of eq3 ? eq(eq3, mv[5]) : [])
            for (const d of eq(MAX_COMPOSED.eq4, mv[3]))
              for (const e of eq(MAX_COMPOSED.eq5, mv[4])) {
                const key = (a + b + c + d + e).split('/').filter(Boolean).join('/');
                expect(effective.has(key), `candidate ${key}`).toBe(true);
              }
    }
  });

  // One table on the page (the log4j "immutable containers" variation) shows the Base vector without
  // E:P next to 8.2, the score the same page elsewhere gives that vector with E:P. The reference
  // scores the vector without E:P 9.2 and with E:P 8.2, as the port does. This is the only accepted
  // difference: any other mismatch fails, and so does this one disappearing.
  const PAGE_ERRATA = ['CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N: 9.2, published 8.2'];

  it("matches every pair on FIRST's published examples page except its one known error", () => {
    const data = fixture('examples.json') as { count: number; pairs: [string, number][] };
    expect(data.pairs).toHaveLength(data.count);
    expect(data.count).toBe(67);
    const mismatches = data.pairs
      .filter(([vector, score]) => scoreCvss4(vector).score !== score)
      .map(([vector, score]) => `${vector}: ${scoreCvss4(vector).score}, published ${score}`);
    expect(mismatches).toEqual(PAGE_ERRATA);
    // The same page scores the vector with E:P as 8.2, and so does the port.
    expect(data.pairs).toContainEqual(['CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:P', 8.2]);
    expect(scoreCvss4('CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:P').score).toBe(8.2);
  });
});
