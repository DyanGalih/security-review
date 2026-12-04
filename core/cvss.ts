/*!
Copyright (c) 2023 FIRST.ORG, Inc., Red Hat, and contributors

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

Ported from https://github.com/FIRSTdotorg/cvss-v4-calculator at c5b0d409ae9f57c44264c6ce5f27d89298e1d32a
*/
// CVSS 4.0 scoring: a port of cvss_score.js (cvss_score, macroVector, m) and the vector rules of
// the CVSS 4.0 specification. Arithmetic follows the reference step by step; do not reorder it.

import { CVSS4_METRICS, CVSS4_BASE_METRICS, MACRO_SCORES, MAX_COMPOSED, MAX_SEVERITY } from './cvss-lookup.js';

export type Cvss4Rating = 'None' | 'Low' | 'Medium' | 'High' | 'Critical';
export type Cvss4Nomenclature = 'CVSS-B' | 'CVSS-BT' | 'CVSS-BE' | 'CVSS-BTE';

export interface Cvss4Result {
  /** The vector rebuilt in specification order, without metrics whose value is X. */
  vector: string;
  score: number;
  rating: Cvss4Rating;
  nomenclature: Cvss4Nomenclature;
  /** Six digits, EQ1 to EQ6. */
  macroVector: string;
}

/**
 * A vector the scorer cannot accept. The message holds only fixed text, metric names from the
 * CVSS 4.0 metric list, and a 1-based segment index; never text from the input.
 */
export class CvssVectorError extends Error {
  readonly segment: number | undefined;
  constructor(message: string, segment?: number) {
    super(segment === undefined ? message : `${message} (segment ${segment})`);
    this.name = 'CvssVectorError';
    this.segment = segment;
  }
}

/** A state the reference never reaches for a valid vector. Callers must treat it as a failure. */
export class CvssInternalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CvssInternalError';
  }
}

const MAX_VECTOR_LENGTH = 256;
const PREFIX = 'CVSS:4.0';
const METRIC_NAMES: readonly string[] = [...CVSS4_METRICS.keys()];
const METRIC_POSITION: ReadonlyMap<string, number> = new Map(METRIC_NAMES.map((name, i) => [name, i]));
const BASE_COUNT = CVSS4_BASE_METRICS.length;

/** Parses a vector under the strict syntax and returns the metrics it sets, in order. */
export function parseCvss4(input: string): ReadonlyMap<string, string> {
  if (typeof input !== 'string') throw new CvssVectorError('vector must be a string');
  if (input.length > MAX_VECTOR_LENGTH) throw new CvssVectorError('vector is too long');
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 0x21 || code > 0x7e) {
      throw new CvssVectorError('vector contains a space or a character that is not printable ASCII');
    }
  }

  const segments = input.split('/');
  if (segments[0] !== PREFIX) throw new CvssVectorError('vector must start with CVSS:4.0', 1);

  const metrics = new Map<string, string>();
  let cursor = 0;
  for (let s = 1; s < segments.length; s++) {
    const segment = segments[s];
    const index = s + 1;
    const colon = segment.indexOf(':');
    if (colon <= 0 || colon === segment.length - 1 || segment.indexOf(':', colon + 1) !== -1) {
      throw new CvssVectorError('malformed segment', index);
    }
    const position = METRIC_POSITION.get(segment.slice(0, colon));
    if (position === undefined) throw new CvssVectorError('unknown metric', index);
    if (position < cursor) throw new CvssVectorError('metric out of order or repeated', index);
    for (let p = cursor; p < position && p < BASE_COUNT; p++) {
      throw new CvssVectorError(`missing mandatory metric ${METRIC_NAMES[p]}`);
    }
    const name = METRIC_NAMES[position];
    const allowed = CVSS4_METRICS.get(name) ?? [];
    const value = segment.slice(colon + 1);
    if (!allowed.includes(value)) throw new CvssVectorError(`invalid value for ${name}`, index);
    metrics.set(name, value);
    cursor = position + 1;
  }
  if (cursor < BASE_COUNT) throw new CvssVectorError(`missing mandatory metric ${METRIC_NAMES[cursor]}`);
  return metrics;
}

type ScoringMetric =
  | 'AV' | 'AC' | 'AT' | 'PR' | 'UI' | 'VC' | 'VI' | 'VA' | 'SC' | 'SI' | 'SA'
  | 'E' | 'CR' | 'IR' | 'AR' | 'MSI' | 'MSA';

/** The values every scoring step reads (the reference's `m()`), resolved once. */
export type EffectiveMetrics = Readonly<Record<ScoringMetric, string>>;

/**
 * Applies the reference's `m()` rules: absent metrics are X; E:X reads as A; CR, IR, AR X read
 * as H; a modified Base metric other than X replaces its Base metric. MSI and MSA are kept as
 * written for the EQ4 test, as the reference reads them.
 */
export function effectiveMetrics(parsed: ReadonlyMap<string, string>): EffectiveMetrics {
  const raw = (name: string): string => parsed.get(name) ?? 'X';
  const modifiedOr = (name: ScoringMetric): string => {
    const modified = raw(`M${name}`);
    return modified !== 'X' ? modified : raw(name);
  };
  const orDefault = (name: string, fallback: string): string => {
    const value = raw(name);
    return value === 'X' ? fallback : value;
  };
  return Object.freeze({
    AV: modifiedOr('AV'),
    AC: modifiedOr('AC'),
    AT: modifiedOr('AT'),
    PR: modifiedOr('PR'),
    UI: modifiedOr('UI'),
    VC: modifiedOr('VC'),
    VI: modifiedOr('VI'),
    VA: modifiedOr('VA'),
    SC: modifiedOr('SC'),
    SI: modifiedOr('SI'),
    SA: modifiedOr('SA'),
    E: orDefault('E', 'A'),
    CR: orDefault('CR', 'H'),
    IR: orDefault('IR', 'H'),
    AR: orDefault('AR', 'H'),
    MSI: raw('MSI'),
    MSA: raw('MSA'),
  });
}

/** The reference's `macroVector`. */
export function macroVector(m: EffectiveMetrics): string {
  let eq1: string;
  if (m.AV === 'N' && m.PR === 'N' && m.UI === 'N') {
    eq1 = '0';
  } else if ((m.AV === 'N' || m.PR === 'N' || m.UI === 'N') && !(m.AV === 'N' && m.PR === 'N' && m.UI === 'N') && !(m.AV === 'P')) {
    eq1 = '1';
  } else if (m.AV === 'P' || !(m.AV === 'N' || m.PR === 'N' || m.UI === 'N')) {
    eq1 = '2';
  } else {
    throw new CvssInternalError('no EQ1 level');
  }

  const eq2 = m.AC === 'L' && m.AT === 'N' ? '0' : '1';

  let eq3: string;
  if (m.VC === 'H' && m.VI === 'H') {
    eq3 = '0';
  } else if (!(m.VC === 'H' && m.VI === 'H') && (m.VC === 'H' || m.VI === 'H' || m.VA === 'H')) {
    eq3 = '1';
  } else {
    eq3 = '2';
  }

  let eq4: string;
  if (m.MSI === 'S' || m.MSA === 'S') {
    eq4 = '0';
  } else if (m.SC === 'H' || m.SI === 'H' || m.SA === 'H') {
    eq4 = '1';
  } else {
    eq4 = '2';
  }

  let eq5: string;
  if (m.E === 'A') eq5 = '0';
  else if (m.E === 'P') eq5 = '1';
  else if (m.E === 'U') eq5 = '2';
  else throw new CvssInternalError('no EQ5 level');

  const eq6 =
    (m.CR === 'H' && m.VC === 'H') || (m.IR === 'H' && m.VI === 'H') || (m.AR === 'H' && m.VA === 'H') ? '0' : '1';

  return eq1 + eq2 + eq3 + eq4 + eq5 + eq6;
}

// Level of each metric value, from cvss_score.js. Lower is more severe.
const levels = (entries: [string, number][]): ReadonlyMap<string, number> => new Map(entries);
const AV_LEVELS = levels([['N', 0.0], ['A', 0.1], ['L', 0.2], ['P', 0.3]]);
const PR_LEVELS = levels([['N', 0.0], ['L', 0.1], ['H', 0.2]]);
const UI_LEVELS = levels([['N', 0.0], ['P', 0.1], ['A', 0.2]]);
const AC_LEVELS = levels([['L', 0.0], ['H', 0.1]]);
const AT_LEVELS = levels([['N', 0.0], ['P', 0.1]]);
const VC_LEVELS = levels([['H', 0.0], ['L', 0.1], ['N', 0.2]]);
const VI_LEVELS = levels([['H', 0.0], ['L', 0.1], ['N', 0.2]]);
const VA_LEVELS = levels([['H', 0.0], ['L', 0.1], ['N', 0.2]]);
const SC_LEVELS = levels([['H', 0.1], ['L', 0.2], ['N', 0.3]]);
const SI_LEVELS = levels([['S', 0.0], ['H', 0.1], ['L', 0.2], ['N', 0.3]]);
const SA_LEVELS = levels([['S', 0.0], ['H', 0.1], ['L', 0.2], ['N', 0.3]]);
const CR_LEVELS = levels([['H', 0.0], ['M', 0.1], ['L', 0.2]]);
const IR_LEVELS = levels([['H', 0.0], ['M', 0.1], ['L', 0.2]]);
const AR_LEVELS = levels([['H', 0.0], ['M', 0.1], ['L', 0.2]]);

/** A missing level reads as NaN, as `undefined` arithmetic does in the reference. */
const level = (table: ReadonlyMap<string, number>, value: string | undefined): number =>
  value === undefined ? NaN : (table.get(value) ?? NaN);

/** Severity distances from a candidate maximal vector, one per metric. */
export interface SeverityDistances {
  AV: number; PR: number; UI: number; AC: number; AT: number;
  VC: number; VI: number; VA: number; SC: number; SI: number; SA: number;
  CR: number; IR: number; AR: number;
}

/**
 * Returns the distances from the first candidate the vector does not exceed in any metric. The
 * reference would fall back to the last candidate's distances; no effective vector reaches that,
 * so it is an internal error here.
 */
export function selectMaxVector(m: EffectiveMetrics, candidates: readonly ReadonlyMap<string, string>[]): SeverityDistances {
  for (const max of candidates) {
    const d: SeverityDistances = {
      AV: level(AV_LEVELS, m.AV) - level(AV_LEVELS, max.get('AV')),
      PR: level(PR_LEVELS, m.PR) - level(PR_LEVELS, max.get('PR')),
      UI: level(UI_LEVELS, m.UI) - level(UI_LEVELS, max.get('UI')),
      AC: level(AC_LEVELS, m.AC) - level(AC_LEVELS, max.get('AC')),
      AT: level(AT_LEVELS, m.AT) - level(AT_LEVELS, max.get('AT')),
      VC: level(VC_LEVELS, m.VC) - level(VC_LEVELS, max.get('VC')),
      VI: level(VI_LEVELS, m.VI) - level(VI_LEVELS, max.get('VI')),
      VA: level(VA_LEVELS, m.VA) - level(VA_LEVELS, max.get('VA')),
      SC: level(SC_LEVELS, m.SC) - level(SC_LEVELS, max.get('SC')),
      SI: level(SI_LEVELS, m.SI) - level(SI_LEVELS, max.get('SI')),
      SA: level(SA_LEVELS, m.SA) - level(SA_LEVELS, max.get('SA')),
      CR: level(CR_LEVELS, m.CR) - level(CR_LEVELS, max.get('CR')),
      IR: level(IR_LEVELS, m.IR) - level(IR_LEVELS, max.get('IR')),
      AR: level(AR_LEVELS, m.AR) - level(AR_LEVELS, max.get('AR')),
    };
    if ([d.AV, d.PR, d.UI, d.AC, d.AT, d.VC, d.VI, d.VA, d.SC, d.SI, d.SA, d.CR, d.IR, d.AR].some((x) => x < 0)) {
      continue;
    }
    return d;
  }
  throw new CvssInternalError('no qualifying maximal vector');
}

/** Clamps and rounds as the reference does; a non-finite value is an internal error. */
export function finishScore(value: number): number {
  if (!Number.isFinite(value)) throw new CvssInternalError('non-finite score');
  let v = value;
  if (v < 0) v = 0.0;
  if (v > 10) v = 10.0;
  return Math.round(v * 10) / 10;
}

/** Splits a reference vector part such as `AV:N/PR:N/UI:N/` into metric/value pairs. */
const splitParts = (part: string): [string, string][] =>
  part
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => {
      const [k, v] = s.split(':');
      return [k, v];
    });

/** The candidate maximal vectors of a MacroVector, composed in the reference's nested order. */
function maxVectors(mv: string): ReadonlyMap<string, string>[] {
  const pick = <T>(map: ReadonlyMap<number, T>, digit: string): T => {
    const v = map.get(Number(digit));
    if (v === undefined) throw new CvssInternalError('no maximal vector for MacroVector');
    return v;
  };
  const eq1Maxes = pick(MAX_COMPOSED.eq1, mv[0]);
  const eq2Maxes = pick(MAX_COMPOSED.eq2, mv[1]);
  const eq3Eq6Maxes = pick(pick(MAX_COMPOSED.eq3, mv[2]), mv[5]);
  const eq4Maxes = pick(MAX_COMPOSED.eq4, mv[3]);
  const eq5Maxes = pick(MAX_COMPOSED.eq5, mv[4]);
  const result: ReadonlyMap<string, string>[] = [];
  for (const eq1Max of eq1Maxes) {
    for (const eq2Max of eq2Maxes) {
      for (const eq3Eq6Max of eq3Eq6Maxes) {
        for (const eq4Max of eq4Maxes) {
          for (const eq5Max of eq5Maxes) {
            result.push(new Map(splitParts(eq1Max + eq2Max + eq3Eq6Max + eq4Max + eq5Max)));
          }
        }
      }
    }
  }
  return result;
}

const lookup = (mv: string): number => MACRO_SCORES.get(mv) ?? NaN;

/** The reference's `cvss_score`, given effective values and their MacroVector. */
export function scoreEffective(m: EffectiveMetrics, mv: string): number {
  // Exception for no impact on system (shortcut)
  if ([m.VC, m.VI, m.VA, m.SC, m.SI, m.SA].every((v) => v === 'N')) {
    return 0.0;
  }

  let value = lookup(mv);

  const eq1 = parseInt(mv[0], 10);
  const eq2 = parseInt(mv[1], 10);
  const eq3 = parseInt(mv[2], 10);
  const eq4 = parseInt(mv[3], 10);
  const eq5 = parseInt(mv[4], 10);
  const eq6 = parseInt(mv[5], 10);

  // Next lower MacroVectors; a missing one scores NaN and is ignored below.
  const eq1NextLower = ''.concat(String(eq1 + 1), String(eq2), String(eq3), String(eq4), String(eq5), String(eq6));
  const eq2NextLower = ''.concat(String(eq1), String(eq2 + 1), String(eq3), String(eq4), String(eq5), String(eq6));
  const eq4NextLower = ''.concat(String(eq1), String(eq2), String(eq3), String(eq4 + 1), String(eq5), String(eq6));
  const eq5NextLower = ''.concat(String(eq1), String(eq2), String(eq3), String(eq4), String(eq5 + 1), String(eq6));

  const scoreEq1NextLower = lookup(eq1NextLower);
  const scoreEq2NextLower = lookup(eq2NextLower);

  // EQ3 and EQ6 are related.
  let scoreEq3Eq6NextLower: number;
  if (eq3 === 0 && eq6 === 0) {
    // 00 --> 01 (left) or 00 --> 10 (right): take the higher score, as the reference compares.
    const left = lookup(''.concat(String(eq1), String(eq2), String(eq3), String(eq4), String(eq5), String(eq6 + 1)));
    const right = lookup(''.concat(String(eq1), String(eq2), String(eq3 + 1), String(eq4), String(eq5), String(eq6)));
    scoreEq3Eq6NextLower = left > right ? left : right;
  } else {
    let next: string;
    if (eq3 === 1 && eq6 === 1) {
      next = ''.concat(String(eq1), String(eq2), String(eq3 + 1), String(eq4), String(eq5), String(eq6));
    } else if (eq3 === 0 && eq6 === 1) {
      next = ''.concat(String(eq1), String(eq2), String(eq3 + 1), String(eq4), String(eq5), String(eq6));
    } else if (eq3 === 1 && eq6 === 0) {
      next = ''.concat(String(eq1), String(eq2), String(eq3), String(eq4), String(eq5), String(eq6 + 1));
    } else {
      // 21 --> 32 (does not exist)
      next = ''.concat(String(eq1), String(eq2), String(eq3 + 1), String(eq4), String(eq5), String(eq6 + 1));
    }
    scoreEq3Eq6NextLower = lookup(next);
  }

  const scoreEq4NextLower = lookup(eq4NextLower);
  const scoreEq5NextLower = lookup(eq5NextLower);

  const d = selectMaxVector(m, maxVectors(mv));

  const currentSeverityDistanceEq1 = d.AV + d.PR + d.UI;
  const currentSeverityDistanceEq2 = d.AC + d.AT;
  const currentSeverityDistanceEq3Eq6 = d.VC + d.VI + d.VA + d.CR + d.IR + d.AR;
  const currentSeverityDistanceEq4 = d.SC + d.SI + d.SA;

  const step = 0.1;

  // Maximal scoring difference; NaN when there is no lower MacroVector.
  const availableDistanceEq1 = value - scoreEq1NextLower;
  const availableDistanceEq2 = value - scoreEq2NextLower;
  const availableDistanceEq3Eq6 = value - scoreEq3Eq6NextLower;
  const availableDistanceEq4 = value - scoreEq4NextLower;
  const availableDistanceEq5 = value - scoreEq5NextLower;

  let nExistingLower = 0;
  let normalizedSeverityEq1 = 0;
  let normalizedSeverityEq2 = 0;
  let normalizedSeverityEq3Eq6 = 0;
  let normalizedSeverityEq4 = 0;
  let normalizedSeverityEq5 = 0;

  const severity = (map: ReadonlyMap<number, number> | undefined, key: number): number => map?.get(key) ?? NaN;
  // Multiply by step because the distance is pure.
  const maxSeverityEq1 = severity(MAX_SEVERITY.eq1, eq1) * step;
  const maxSeverityEq2 = severity(MAX_SEVERITY.eq2, eq2) * step;
  const maxSeverityEq3Eq6 = severity(MAX_SEVERITY.eq3eq6.get(eq3), eq6) * step;
  const maxSeverityEq4 = severity(MAX_SEVERITY.eq4, eq4) * step;

  if (!isNaN(availableDistanceEq1)) {
    nExistingLower = nExistingLower + 1;
    const percentToNextEq1Severity = currentSeverityDistanceEq1 / maxSeverityEq1;
    normalizedSeverityEq1 = availableDistanceEq1 * percentToNextEq1Severity;
  }
  if (!isNaN(availableDistanceEq2)) {
    nExistingLower = nExistingLower + 1;
    const percentToNextEq2Severity = currentSeverityDistanceEq2 / maxSeverityEq2;
    normalizedSeverityEq2 = availableDistanceEq2 * percentToNextEq2Severity;
  }
  if (!isNaN(availableDistanceEq3Eq6)) {
    nExistingLower = nExistingLower + 1;
    const percentToNextEq3Eq6Severity = currentSeverityDistanceEq3Eq6 / maxSeverityEq3Eq6;
    normalizedSeverityEq3Eq6 = availableDistanceEq3Eq6 * percentToNextEq3Eq6Severity;
  }
  if (!isNaN(availableDistanceEq4)) {
    nExistingLower = nExistingLower + 1;
    const percentToNextEq4Severity = currentSeverityDistanceEq4 / maxSeverityEq4;
    normalizedSeverityEq4 = availableDistanceEq4 * percentToNextEq4Severity;
  }
  if (!isNaN(availableDistanceEq5)) {
    // For EQ5 the percentage is always 0.
    nExistingLower = nExistingLower + 1;
    const percentToNextEq5Severity = 0;
    normalizedSeverityEq5 = availableDistanceEq5 * percentToNextEq5Severity;
  }

  let meanDistance: number;
  if (nExistingLower === 0) {
    meanDistance = 0;
  } else {
    meanDistance =
      (normalizedSeverityEq1 + normalizedSeverityEq2 + normalizedSeverityEq3Eq6 + normalizedSeverityEq4 + normalizedSeverityEq5) /
      nExistingLower;
  }

  value -= meanDistance;
  return finishScore(value);
}

/** The CVSS 4.0 qualitative rating of a rounded score. */
export function cvss4Rating(score: number): Cvss4Rating {
  if (score === 0) return 'None';
  if (score < 4.0) return 'Low';
  if (score < 7.0) return 'Medium';
  if (score < 9.0) return 'High';
  return 'Critical';
}

const ENVIRONMENTAL = ['CR', 'IR', 'AR', ...CVSS4_BASE_METRICS.map((name) => `M${name}`)];

/** Names the metric groups the vector uses, counting only values other than X. */
export function cvss4Nomenclature(parsed: ReadonlyMap<string, string>): Cvss4Nomenclature {
  const set = (name: string): boolean => {
    const v = parsed.get(name);
    return v !== undefined && v !== 'X';
  };
  const threat = set('E');
  const environmental = ENVIRONMENTAL.some(set);
  if (threat && environmental) return 'CVSS-BTE';
  if (threat) return 'CVSS-BT';
  if (environmental) return 'CVSS-BE';
  return 'CVSS-B';
}

/** Rebuilds the vector in specification order, dropping metrics whose value is X. */
function canonicalVector(parsed: ReadonlyMap<string, string>): string {
  const parts = [PREFIX];
  for (const name of METRIC_NAMES) {
    const v = parsed.get(name);
    if (v !== undefined && v !== 'X') parts.push(`${name}:${v}`);
  }
  return parts.join('/');
}

/** Parses and scores a CVSS 4.0 vector. Throws CvssVectorError or CvssInternalError. */
export function scoreCvss4(input: string): Cvss4Result {
  const parsed = parseCvss4(input);
  const effective = effectiveMetrics(parsed);
  const mv = macroVector(effective);
  const score = scoreEffective(effective, mv);
  return {
    vector: canonicalVector(parsed),
    score,
    rating: cvss4Rating(score),
    nomenclature: cvss4Nomenclature(parsed),
    macroVector: mv,
  };
}
