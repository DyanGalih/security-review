// The one encoding of the CVSS 4.0 effective metric space that the generator (proof and fixture
// modes) and the recheck share. Changing it changes the proof digest; it is pinned in proof.json.

import { CVSS4_BASE_METRICS, CVSS4_METRICS } from '../../../core/cvss-lookup.js';

export type Pair = readonly [string, string];

/** Effective values in enumeration order; SI and SA include S, in an order set here. */
export const EFFECTIVE_VALUES = {
  AV: ['N', 'A', 'L', 'P'],
  AC: ['L', 'H'],
  AT: ['N', 'P'],
  PR: ['N', 'L', 'H'],
  UI: ['N', 'P', 'A'],
  VC: ['H', 'L', 'N'],
  VI: ['H', 'L', 'N'],
  VA: ['H', 'L', 'N'],
  SC: ['H', 'L', 'N'],
  SI: ['H', 'L', 'N', 'S'],
  SA: ['H', 'L', 'N', 'S'],
  E: ['A', 'P', 'U'],
  CR: ['H', 'M', 'L'],
  IR: ['H', 'M', 'L'],
  AR: ['H', 'M', 'L'],
} as const satisfies Record<string, readonly string[]>;

export type EffectiveName = keyof typeof EFFECTIVE_VALUES;
export type Combination = Readonly<Record<EffectiveName, string>>;

const EFFECTIVE_NAMES = Object.keys(EFFECTIVE_VALUES) as EffectiveName[];
export const EFFECTIVE_COUNT = 15_116_544;

const valuesOf = (name: string): readonly string[] => CVSS4_METRICS.get(name) ?? [];
export const BASE_ONLY_COUNT = 104_976;

/** Decodes a mixed-radix index; the last name varies fastest, as nested loops would. */
function decode<N extends string>(index: number, names: readonly N[], lists: (name: N) => readonly string[]): Record<N, string> {
  const out = {} as Record<N, string>;
  let rest = index;
  for (let i = names.length - 1; i >= 0; i--) {
    const list = lists(names[i]);
    out[names[i]] = list[rest % list.length];
    rest = Math.floor(rest / list.length);
  }
  return out;
}

/** The effective combination at an index of the enumeration (0 to EFFECTIVE_COUNT - 1). */
export function effectiveAt(index: number): Combination {
  return decode(index, EFFECTIVE_NAMES, (name) => EFFECTIVE_VALUES[name]);
}

/** The Base-only vector at an index: nested loops over the Base metrics in specification order. */
export function baseOnlyPairs(index: number): Pair[] {
  const values = decode(index, CVSS4_BASE_METRICS, valuesOf);
  return CVSS4_BASE_METRICS.map((name) => [name, values[name]] as const);
}

const THREAT_ENV: readonly EffectiveName[] = ['E', 'CR', 'IR', 'AR'];

/** Pass 1: Base metrics carry the effective values; effective S is Base H plus MSI:S or MSA:S. */
export function pass1Pairs(c: Combination): Pair[] {
  const pairs: Pair[] = [];
  for (const name of CVSS4_BASE_METRICS) {
    const v = c[name as EffectiveName];
    pairs.push([name, v === 'S' ? 'H' : v]);
  }
  for (const name of THREAT_ENV) pairs.push([name, c[name]]);
  if (c.SI === 'S') pairs.push(['MSI', 'S']);
  if (c.SA === 'S') pairs.push(['MSA', 'S']);
  return pairs;
}

/**
 * Pass 2: every Base metric takes the first value in its list that differs from the effective
 * one (Base L for effective S), and the effective value is carried by its modified metric.
 */
export function pass2Pairs(c: Combination): Pair[] {
  const pairs: Pair[] = [];
  for (const name of CVSS4_BASE_METRICS) {
    const v = c[name as EffectiveName];
    const other = v === 'S' ? 'L' : (valuesOf(name).find((x) => x !== v) ?? v);
    pairs.push([name, other]);
  }
  for (const name of THREAT_ENV) pairs.push([name, c[name]]);
  for (const name of CVSS4_BASE_METRICS) pairs.push([`M${name}`, c[name as EffectiveName]]);
  return pairs;
}

/** Writes pairs as a vector; pairs are already in specification order. */
export function toVector(pairs: readonly Pair[]): string {
  return ['CVSS:4.0', ...pairs.map(([k, v]) => `${k}:${v}`)].join('/');
}

/** The object the reference scores: all 32 metrics, X unless the pairs set them. */
export function referenceInput(pairs: readonly Pair[]): Record<string, string> {
  const input: Record<string, string> = {};
  for (const name of CVSS4_METRICS.keys()) input[name] = 'X';
  for (const [name, value] of pairs) {
    if (!CVSS4_METRICS.has(name)) throw new Error('referenceInput: unknown metric');
    input[name] = value;
  }
  return input;
}

/** One digest line per vector. */
export function digestLine(score: number, macroVector: string): string {
  return `${score.toFixed(1)} ${macroVector}\n`;
}

/** Seeded PRNG for the stratified set and test samples. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
