import { describe, it, expect } from 'vitest';
import {
  EFFECTIVE_COUNT,
  EFFECTIVE_VALUES,
  BASE_ONLY_COUNT,
  effectiveAt,
  pass1Pairs,
  pass2Pairs,
  baseOnlyPairs,
  referenceInput,
  toVector,
  mulberry32,
} from './fixtures/cvss4/encoding.js';
import { parseCvss4, effectiveMetrics } from '../core/cvss.js';
import { CVSS4_BASE_METRICS, CVSS4_METRICS } from '../core/cvss-lookup.js';
import type { EffectiveName } from './fixtures/cvss4/encoding.js';

describe('cvss fixture encoding', () => {
  it('builds a complete reference input from the enumerator, X unless set', () => {
    const input = referenceInput(baseOnlyPairs(0));
    expect(Object.keys(input)).toHaveLength(32);
    expect(Object.keys(input)).toEqual([...CVSS4_METRICS.keys()]);
    expect(input.AV).toBe('N');
    expect(input.E).toBe('X');
    expect(input.MSI).toBe('X');
    const withThreat = referenceInput([...baseOnlyPairs(0), ['E', 'U']]);
    expect(withThreat.E).toBe('U');
  });

  it('enumerates the effective space and the Base-only space with the expected counts', () => {
    const product = Object.values(EFFECTIVE_VALUES).reduce((n, values) => n * values.length, 1);
    expect(product).toBe(15_116_544);
    expect(EFFECTIVE_COUNT).toBe(product);
    const base = CVSS4_BASE_METRICS.reduce((n, name) => n * (CVSS4_METRICS.get(name) ?? []).length, 1);
    expect(BASE_ONLY_COUNT).toBe(104_976);
    expect(base).toBe(BASE_ONLY_COUNT);
    expect(EFFECTIVE_VALUES.SI).toEqual(['H', 'L', 'N', 'S']);
  });

  it('writes pass 2 with every Base metric differing and the same effective values as pass 1', () => {
    const random = mulberry32(20261204);
    for (let n = 0; n < 10_000; n++) {
      const combination = effectiveAt(Math.floor(random() * EFFECTIVE_COUNT));
      const one = pass1Pairs(combination);
      const two = pass2Pairs(combination);
      const twoMap = new Map(two);
      for (const name of CVSS4_BASE_METRICS) {
        const effective = combination[name as EffectiveName];
        expect(twoMap.get(name)).not.toBe(effective);
        expect(twoMap.get(`M${name}`)).toBe(effective);
      }
      const e1 = effectiveMetrics(parseCvss4(toVector(one)));
      const e2 = effectiveMetrics(parseCvss4(toVector(two)));
      for (const key of [...CVSS4_BASE_METRICS, 'E', 'CR', 'IR', 'AR'] as const) {
        expect(e2[key as keyof typeof e2]).toBe(e1[key as keyof typeof e1]);
      }
      // EQ4 reads MSI and MSA as written: both passes must agree on whether either is S.
      expect(e2.MSI === 'S' || e2.MSA === 'S').toBe(e1.MSI === 'S' || e1.MSA === 'S');
    }
  }, 60_000);
});
