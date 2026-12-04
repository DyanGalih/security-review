import { CvssInternalError, CvssVectorError, scoreCvss4 } from './cvss.js';
import type { Cvss4Nomenclature, Cvss4Rating } from './cvss.js';

/** A finding's CVSS 4.0 vector, scored; or why it could not be. `reason` never holds text from the vector. */
export type FindingCvss =
  | { ok: true; score: string; rating: Cvss4Rating; nomenclature: Cvss4Nomenclature }
  | { ok: false; reason: string };

/** Scores a CVSS 4.0 vector for a finding: the score with one decimal, as the report states it. */
export function scoreFindingVector(vector: string): FindingCvss {
  try {
    const result = scoreCvss4(vector);
    return { ok: true, score: result.score.toFixed(1), rating: result.rating, nomenclature: result.nomenclature };
  } catch (err: unknown) {
    if (err instanceof CvssVectorError) return { ok: false, reason: err.message };
    if (err instanceof CvssInternalError) return { ok: false, reason: 'the scorer failed on this vector' };
    throw err;
  }
}

/** True when the value is written as a CVSS 4.0 vector; whether it is a valid one is for the scorer. */
export function looksLikeCvss4Vector(value: string): boolean {
  return value.startsWith('CVSS:4.0/');
}
