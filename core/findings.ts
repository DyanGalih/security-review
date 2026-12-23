import {
  ASVS_REGEX,
  BYPASS_AXES,
  BYPASS_EXECUTION_STATUSES,
  BYPASS_RESULTS,
  CLOSURE_FINDING_FIELDS,
  COMPLETENESS_NOT_RECORDED,
  CONFIDENCE_LEVELS,
  COVERAGE_OUTCOMES,
  COVERAGE_OUTCOMES_REQUIRING_EVIDENCE,
  CVSS4_RATING_SEVERITY,
  CVSS_VERSIONS,
  CWE_REGEX,
  FINDING_CWE_REGEX,
  FINDING_SEVERITIES,
  FIX_GATES,
  FIX_GATES_REQUIRED_FOR_FIX,
  FIX_GATE_STATUSES,
  MIN_BYPASS_AXES,
  MIN_BYPASS_VARIANTS,
  MITRE_REGEX,
  OVERALL_RISKS,
  RED_TEST_RESULTS,
  REVIEW_TYPES,
  VERIFICATION_STATUSES,
  WORKING_TREE_STATES,
} from './schema.js';
import { looksLikeCvss4Vector, scoreFindingVector } from './finding-cvss.js';
import type { CoverageEntry, FindingItem, FindingsReport } from './types.js';

/** Thrown when findings JSON cannot be accepted. Every problem is listed; nothing is reported twice. */
export class FindingsValidationError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Findings JSON failed validation (${errors.length} error${errors.length === 1 ? '' : 's'})`);
    this.name = 'FindingsValidationError';
    this.errors = errors;
  }
}

export interface ParsedFindings {
  report: FindingsReport;
  /**
   * Non-fatal notes: one per missing legacy field class, one per finding whose CVSS 4.0 rating is
   * below its severity, and one counting findings whose CVSS 4.0 vector was read from `cvssScore`.
   */
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function oneOf<T extends readonly string[]>(list: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

/** A finding is legacy when it carries none of the closure fields. */
export function isLegacyFinding(
  finding: Partial<Record<(typeof CLOSURE_FINDING_FIELDS)[number], unknown>>
): boolean {
  return CLOSURE_FINDING_FIELDS.every((field) => finding[field] === undefined);
}

/** A finding has a proposed fix when `proposedFix` holds at least one non-whitespace character. */
export function hasProposedFix(finding: { proposedFix?: unknown }): boolean {
  return isNonEmptyString(finding.proposedFix);
}

/** Review types whose findings may carry an `executed` gate: verify runs checks in its sandbox; export copies records unchanged. */
const EXECUTING_REVIEW_TYPES = ['verify', 'export'] as const;

function validateFixVerification(
  finding: Record<string, unknown>,
  label: string,
  errors: string[],
  reviewType: unknown
): void {
  const record = finding.fixVerification;
  const hasFix = hasProposedFix(finding);
  const legacy = isLegacyFinding(finding);

  // A patch of any other type would be dropped silently by the renderers.
  if (finding.proposedFix !== undefined && finding.proposedFix !== null && typeof finding.proposedFix !== 'string') {
    errors.push(`${label}: proposedFix must be a string`);
  }

  if (record === undefined) {
    if (hasFix && !legacy) errors.push(`${label}: fixVerification is required when proposedFix is present`);
    return;
  }
  if (!isRecord(record)) {
    errors.push(`${label}: fixVerification must be an object`);
    return;
  }
  for (const key of Object.keys(record)) {
    if (key !== 'invariant' && key !== 'gates' && key !== 'bypassMatrix') {
      errors.push(`${label}: fixVerification has unknown key ${JSON.stringify(key)}`);
    }
  }
  if (!isNonEmptyString(record.invariant)) {
    errors.push(`${label}: fixVerification.invariant is required`);
  }
  const gates = record.gates;
  if (!isRecord(gates)) {
    errors.push(`${label}: fixVerification.gates must be an object`);
    return;
  }
  for (const key of Object.keys(gates)) {
    if (!oneOf(FIX_GATES, key)) {
      errors.push(`${label}: fixVerification.gates has unknown gate ${JSON.stringify(key)}`);
    }
  }
  for (const gate of FIX_GATES) {
    const entry = gates[gate];
    const where = `${label}: fixVerification.gates.${gate}`;
    if (!isRecord(entry)) {
      errors.push(`${where} is required`);
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'status' && key !== 'note') errors.push(`${where} has unknown key ${JSON.stringify(key)}`);
    }
    if (!oneOf(FIX_GATE_STATUSES, entry.status)) {
      errors.push(`${where}.status must be one of ${FIX_GATE_STATUSES.join(', ')}`);
      continue;
    }
    if (entry.note !== undefined && entry.note !== null && typeof entry.note !== 'string') {
      errors.push(`${where}.note must be a string`);
    } else if (!isNonEmptyString(entry.note)) {
      errors.push(`${where}.note is required`);
    }
    // Only a review that can run checks may claim one ran; the prompts alone cannot enforce that.
    if (entry.status === 'executed' && !oneOf(EXECUTING_REVIEW_TYPES, reviewType)) {
      const actual = reviewType === undefined ? 'absent' : JSON.stringify(reviewType);
      errors.push(`${where} is executed, but only a verify or export report may record executed (review_type is ${actual})`);
    }
    if (!hasFix) continue;
    if (entry.status === 'failed') {
      errors.push(`${where} failed, so proposedFix must be withheld`);
    } else if (oneOf(FIX_GATES_REQUIRED_FOR_FIX, gate) && entry.status === 'not_done') {
      errors.push(`${where} must be executed or reasoned when proposedFix is present`);
    }
  }

  if (record.bypassMatrix !== undefined) {
    validateBypassMatrix(record.bypassMatrix, gates, hasFix, label, errors, reviewType);
  }
}

function validateBypassMatrix(
  matrix: unknown,
  gates: Record<string, unknown>,
  hasFix: boolean,
  label: string,
  errors: string[],
  reviewType: unknown
): void {
  if (!Array.isArray(matrix)) {
    errors.push(`${label}: fixVerification.bypassMatrix must be an array`);
    return;
  }

  const allowedKeys = new Set(['axis', 'payloadRef', 'expected', 'result', 'evidence', 'executionStatus', 'reason']);
  const applicableAxes = new Set<string>();
  let applicableCount = 0;
  let hasExploited = false;

  for (let i = 0; i < matrix.length; i += 1) {
    const entry = matrix[i];
    const where = `${label}: fixVerification.bypassMatrix[${i}]`;
    if (!isRecord(entry)) {
      errors.push(`${where} must be an object`);
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (!allowedKeys.has(key)) errors.push(`${where} has unknown key ${JSON.stringify(key)}`);
    }
    if (!oneOf(BYPASS_AXES, entry.axis)) {
      errors.push(`${where}.axis must be one of ${BYPASS_AXES.join(', ')}`);
    }
    if (!isNonEmptyString(entry.payloadRef)) {
      errors.push(`${where}.payloadRef is required`);
    }
    if (!isNonEmptyString(entry.expected)) {
      errors.push(`${where}.expected is required`);
    }
    if (!oneOf(BYPASS_RESULTS, entry.result)) {
      errors.push(`${where}.result must be one of ${BYPASS_RESULTS.join(', ')}`);
    }
    if (!isNonEmptyString(entry.evidence)) {
      errors.push(`${where}.evidence is required`);
    }
    if (entry.executionStatus !== undefined) {
      if (!oneOf(BYPASS_EXECUTION_STATUSES, entry.executionStatus)) {
        errors.push(`${where}.executionStatus must be one of ${BYPASS_EXECUTION_STATUSES.join(', ')}`);
      } else if (entry.executionStatus === 'executed' && !oneOf(EXECUTING_REVIEW_TYPES, reviewType)) {
        const actual = reviewType === undefined ? 'absent' : JSON.stringify(reviewType);
        errors.push(`${where}.executionStatus is executed, but only a verify or export report may record executed (review_type is ${actual})`);
      }
    }
    if (entry.reason !== undefined && entry.reason !== null && typeof entry.reason !== 'string') {
      errors.push(`${where}.reason must be a string`);
    }
    if (entry.result === 'not_applicable') {
      if (!isNonEmptyString(entry.reason)) {
        errors.push(`${where}.reason is required when result is not_applicable`);
      }
      continue;
    }
    if (typeof entry.axis === 'string' && oneOf(BYPASS_AXES, entry.axis)) {
      applicableAxes.add(entry.axis);
    }
    applicableCount += 1;
    if (entry.result === 'exploited') {
      hasExploited = true;
    }
  }

  const bypassGate = isRecord(gates.bypassReview) ? gates.bypassReview.status : undefined;
  if (hasExploited) {
    if (bypassGate !== 'failed') {
      errors.push(`${label}: fixVerification.gates.bypassReview must be failed when any bypassMatrix variant is exploited`);
    }
    if (hasFix && bypassGate !== 'failed') {
      errors.push(`${label}: fixVerification.bypassMatrix has exploited variant, so proposedFix must be withheld`);
    }
    return;
  }

  if (bypassGate === 'executed' || bypassGate === 'reasoned') {
    if (applicableAxes.size < MIN_BYPASS_AXES) {
      errors.push(
        `${label}: fixVerification.bypassMatrix requires at least ${MIN_BYPASS_AXES} distinct applicable axes (found ${applicableAxes.size})`
      );
    }
    if (applicableCount < MIN_BYPASS_VARIANTS) {
      errors.push(
        `${label}: fixVerification.bypassMatrix requires at least ${MIN_BYPASS_VARIANTS} applicable variants (found ${applicableCount})`
      );
    }
  }
}

function validateRedTest(finding: Record<string, unknown>, label: string, errors: string[]): void {
  const redTest = finding.redTest;
  if (redTest === undefined) return;
  if (!isRecord(redTest)) {
    errors.push(`${label}: redTest must be an object`);
    return;
  }
  const allowedKeys = new Set(['path', 'preFixResult', 'postFixResult', 'note']);
  for (const key of Object.keys(redTest)) {
    if (!allowedKeys.has(key)) errors.push(`${label}: redTest has unknown key ${JSON.stringify(key)}`);
  }
  if (!isNonEmptyString(redTest.path)) {
    errors.push(`${label}: redTest.path is required`);
  }
  if (!oneOf(RED_TEST_RESULTS, redTest.preFixResult)) {
    errors.push(`${label}: redTest.preFixResult must be one of ${RED_TEST_RESULTS.join(', ')}`);
  } else if (redTest.preFixResult !== 'failed') {
    errors.push(`${label}: redTest.preFixResult must be failed (red test never failed before fix)`);
  }
  if (!oneOf(RED_TEST_RESULTS, redTest.postFixResult)) {
    errors.push(`${label}: redTest.postFixResult must be one of ${RED_TEST_RESULTS.join(', ')}`);
  }
  if (redTest.note !== undefined && redTest.note !== null && typeof redTest.note !== 'string') {
    errors.push(`${label}: redTest.note must be a string`);
  }
}

/** A CVSS 4.0 vector the loader scored; `migrated` when it was read from `cvssScore`. */
interface ScoredCvss {
  vector: string;
  score: string;
  migrated: boolean;
}

const NUMERIC_SCORE = /^\d+(\.\d+)?$/;

/**
 * Checks a finding's CVSS fields and scores a CVSS 4.0 vector. Messages never repeat the vector, and a
 * supplied score is echoed only when it is a plain number.
 */
function validateCvss(
  finding: Record<string, unknown>,
  label: string,
  errors: string[],
  warnings: string[]
): ScoredCvss | undefined {
  const { cvssScore: score, cvssVector: vector, cvssVersion: version } = finding;
  const before = errors.length;
  if (score !== undefined && !isNonEmptyString(score)) {
    errors.push(`${label}: cvssScore must be a non-empty string`);
  }
  if (vector !== undefined && !isNonEmptyString(vector)) {
    errors.push(`${label}: cvssVector must be a non-empty string`);
  }
  if (version !== undefined && !oneOf(CVSS_VERSIONS, version)) {
    errors.push(`${label}: cvssVersion must be 3.1 or 4.0`);
  }
  if (errors.length > before) return undefined;
  const suppliedScore = score as string | undefined;
  const suppliedVector = vector as string | undefined;

  if (version === undefined) {
    if (suppliedScore !== undefined || suppliedVector !== undefined) {
      errors.push(`${label}: cvssVersion is required when cvssScore or cvssVector is present`);
    }
    return undefined;
  }
  if (suppliedVector !== undefined && !suppliedVector.startsWith(`CVSS:${String(version)}/`)) {
    errors.push(`${label}: cvssVector must start with CVSS:<version>/ to match cvssVersion`);
    return undefined;
  }
  if (version !== '4.0') return undefined;

  let scoredVector: string;
  let migrated = false;
  if (suppliedVector !== undefined) {
    scoredVector = suppliedVector;
  } else if (suppliedScore !== undefined && looksLikeCvss4Vector(suppliedScore)) {
    scoredVector = suppliedScore;
    migrated = true;
  } else {
    return undefined;
  }

  const result = scoreFindingVector(scoredVector);
  if (!result.ok) {
    // A malformed vector in cvssScore is not a vector; it stays valid as it always was.
    if (!migrated) errors.push(`${label}: cvssVector is not a valid CVSS 4.0 vector (${result.reason})`);
    return undefined;
  }

  if (!migrated && suppliedScore !== undefined) {
    const trimmed = suppliedScore.trim();
    const numeric = NUMERIC_SCORE.test(trimmed);
    if (!numeric || Number(trimmed) !== Number(result.score)) {
      const shown = numeric ? trimmed : '(not a number)';
      errors.push(`${label}: cvssScore ${shown} does not match ${result.score} computed from cvssVector`);
    }
  }

  const severity = typeof finding.severity === 'string' ? finding.severity.toUpperCase() : undefined;
  if (oneOf(FINDING_SEVERITIES, severity)) {
    const ratedIndex = FINDING_SEVERITIES.indexOf(CVSS4_RATING_SEVERITY[result.rating]);
    const severityIndex = FINDING_SEVERITIES.indexOf(severity);
    // Lower index is more severe.
    if (ratedIndex < severityIndex) {
      errors.push(`${label}: CVSS 4.0 rating ${result.rating} is above severity ${severity}`);
    } else if (ratedIndex > severityIndex) {
      warnings.push(`${label}: CVSS 4.0 rating ${result.rating} is below severity ${severity}`);
    }
  }

  return { vector: scoredVector, score: result.score, migrated };
}

function validateFinding(
  finding: Record<string, unknown>,
  label: string,
  errors: string[],
  warnings: string[],
  reviewType: unknown
): ScoredCvss | undefined {
  if (!isNonEmptyString(finding.id)) {
    errors.push(`${label}: id is required`);
  }
  if (!isNonEmptyString(finding.title)) {
    errors.push(`${label}: title is required`);
  }
  if (!oneOf(FINDING_SEVERITIES, typeof finding.severity === 'string' ? finding.severity.toUpperCase() : finding.severity)) {
    errors.push(`${label}: severity must be one of ${FINDING_SEVERITIES.join(', ')}`);
  }
  if (!isNonEmptyString(finding.category)) {
    errors.push(`${label}: category is required`);
  }
  if (!isNonEmptyString(finding.description)) {
    errors.push(`${label}: description is required`);
  }
  if (finding.cwe !== undefined && (typeof finding.cwe !== 'string' || !FINDING_CWE_REGEX.test(finding.cwe))) {
    errors.push(`${label}: cwe must match CWE pattern (e.g. CWE-89 or CWE-89: SQL Injection)`);
  }
  if (finding.asvs !== undefined && (typeof finding.asvs !== 'string' || !ASVS_REGEX.test(finding.asvs))) {
    errors.push(`${label}: asvs must match ASVS requirement pattern (e.g. v5.0.0-1.2.5 or V2.1.1)`);
  }
  if (finding.mitre !== undefined && (typeof finding.mitre !== 'string' || !MITRE_REGEX.test(finding.mitre))) {
    errors.push(`${label}: mitre must match MITRE ATT&CK technique pattern (e.g. T1190)`);
  }
  const cvss = validateCvss(finding, label, errors, warnings);

  if (finding.verificationStatus !== undefined && !oneOf(VERIFICATION_STATUSES, finding.verificationStatus)) {
    errors.push(`${label}: verificationStatus must be one of ${VERIFICATION_STATUSES.join(', ')}`);
  }

  validateFixVerification(finding, label, errors, reviewType);
  validateRedTest(finding, label, errors);

  if (isLegacyFinding(finding)) return cvss;

  if (!oneOf(CONFIDENCE_LEVELS, finding.confidence)) {
    errors.push(`${label}: confidence must be one of ${CONFIDENCE_LEVELS.join(', ')}`);
  } else if (finding.confidence !== 'high' && !isNonEmptyString(finding.confidenceRationale)) {
    errors.push(`${label}: confidenceRationale is required when confidence is ${finding.confidence}`);
  }
  if (!isNonEmptyString(finding.counterevidence)) {
    errors.push(`${label}: counterevidence is required`);
  }
  if (!isNonEmptyString(finding.severityChangeConditions)) {
    errors.push(`${label}: severityChangeConditions is required`);
  }
  return cvss;
}

function validateCoverage(coverage: unknown, errors: string[]): void {
  if (coverage === undefined) return;
  if (!Array.isArray(coverage)) {
    errors.push('coverage: must be an array');
    return;
  }
  coverage.forEach((entry, index) => {
    const label = `coverage[${index}]`;
    if (!isRecord(entry)) {
      errors.push(`${label}: must be an object`);
      return;
    }
    const surface = isNonEmptyString(entry.surface) ? entry.surface : undefined;
    if (!surface) errors.push(`${label}: surface is required`);
    if (!isNonEmptyString(entry.riskArea)) errors.push(`${label}: riskArea is required`);
    if (!oneOf(COVERAGE_OUTCOMES, entry.outcome)) {
      errors.push(`${label}: outcome must be one of ${COVERAGE_OUTCOMES.join(', ')}`);
    } else if (
      (COVERAGE_OUTCOMES_REQUIRING_EVIDENCE as readonly string[]).includes(entry.outcome) &&
      !isNonEmptyString(entry.evidence)
    ) {
      errors.push(`${label}${surface ? ` (${surface})` : ''}: evidence is required for outcome ${entry.outcome}`);
    }
  });
}

/**
 * Resolves completeness as the report must state it: absent means incomplete with the
 * "completeness not recorded" caveat. Returns an error message when the input is contradictory.
 */
export function resolveCompleteness(report: {
  coverage_complete?: unknown;
  coverage_caveats?: unknown;
}): { complete: boolean; caveats: string[]; error?: string } {
  const { coverage_complete: complete, coverage_caveats: caveats } = report;

  if (complete === undefined) {
    return { complete: false, caveats: [COMPLETENESS_NOT_RECORDED] };
  }
  if (typeof complete !== 'boolean') {
    return { complete: false, caveats: [], error: 'coverage_complete: must be true or false' };
  }
  if (caveats !== undefined && (!Array.isArray(caveats) || !caveats.every(isNonEmptyString))) {
    return { complete, caveats: [], error: 'coverage_caveats: must be a list of non-empty strings' };
  }
  const list = (caveats as string[] | undefined) ?? [];
  if (!complete && list.length === 0) {
    return { complete, caveats: [], error: 'coverage_caveats: required and non-empty when coverage_complete is false' };
  }
  return { complete, caveats: list };
}

/**
 * Parses and validates findings JSON (an array of findings or a report object).
 * The one loader every command uses; `cli/` decides what to print and how to exit.
 */
export function parseFindingsReport(raw: string): ParsedFindings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    throw new FindingsValidationError([`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`]);
  }

  const errors: string[] = [];
  let base: Record<string, unknown>;
  if (Array.isArray(parsed)) {
    base = { findings: parsed };
  } else if (isRecord(parsed)) {
    base = parsed;
  } else {
    throw new FindingsValidationError(['Expected an array of findings or a findings report object']);
  }

  if (!Array.isArray(base.findings)) {
    throw new FindingsValidationError(['findings: must be an array']);
  }

  const legacyMissing = new Set<string>();
  const cvssWarnings: string[] = [];
  const scored: (ScoredCvss | undefined)[] = [];
  base.findings.forEach((finding, index) => {
    if (!isRecord(finding)) {
      errors.push(`findings[${index}]: must be an object`);
      return;
    }
    const label = `findings[${index}]${isNonEmptyString(finding.id) ? ` (${finding.id})` : ''}`;
    if (isLegacyFinding(finding)) {
      for (const field of CLOSURE_FINDING_FIELDS) legacyMissing.add(field);
      if (hasProposedFix(finding) && finding.fixVerification === undefined) legacyMissing.add('fixVerification');
    }
    scored[index] = validateFinding(finding, label, errors, cvssWarnings, base.review_type);
  });

  validateCoverage(base.coverage, errors);

  if (base.review_type !== undefined && !oneOf(REVIEW_TYPES, base.review_type)) {
    errors.push(`review_type: must be one of ${REVIEW_TYPES.join(', ')}`);
  }

  if (base.overall_risk !== undefined && !oneOf(OVERALL_RISKS, typeof base.overall_risk === 'string' ? base.overall_risk.toUpperCase() : base.overall_risk)) {
    errors.push(`overall_risk: must be one of ${OVERALL_RISKS.join(', ')}`);
  }

  const completeness = resolveCompleteness(base);
  if (completeness.error) errors.push(completeness.error);

  const validateStringArray = (field: string, regex?: RegExp, name?: string) => {
    if (base[field] === undefined) return;
    if (!Array.isArray(base[field])) {
      errors.push(`${field}: must be an array`);
      return;
    }
    base[field].forEach((item: unknown, idx: number) => {
      if (!isNonEmptyString(item)) {
        errors.push(`${field}[${idx}]: must be a non-empty string`);
      } else if (regex && !regex.test(item)) {
        errors.push(`${field}[${idx}]: "${item}" does not match ${name ?? field} pattern`);
      }
    });
  };

  validateStringArray('asvs_requirements', ASVS_REGEX, 'ASVS');
  validateStringArray('mitre_techniques', MITRE_REGEX, 'MITRE ATT&CK');
  validateStringArray('cwe_ids', CWE_REGEX, 'CWE');
  validateStringArray('exclusions');
  validateStringArray('unreadable_areas');
  validateStringArray('source_artifacts');

  if (base.assessment_narrative !== undefined && typeof base.assessment_narrative !== 'string') {
    errors.push('assessment_narrative: must be a string');
  }
  if (base.untracked_files_included !== undefined && typeof base.untracked_files_included !== 'boolean') {
    errors.push('untracked_files_included: must be a boolean');
  }
  if (base.working_tree_state !== undefined && !oneOf(WORKING_TREE_STATES, base.working_tree_state)) {
    errors.push(`working_tree_state: must be one of ${WORKING_TREE_STATES.join(', ')}`);
  }
  if (base.reviewed_commit !== undefined && typeof base.reviewed_commit !== 'string') {
    errors.push('reviewed_commit: must be a string');
  }
  if (base.reviewed_branch !== undefined && typeof base.reviewed_branch !== 'string') {
    errors.push('reviewed_branch: must be a string');
  }
  if (base.commit_or_branch !== undefined && typeof base.commit_or_branch !== 'string') {
    errors.push('commit_or_branch: must be a string');
  }
  if (base.asvs_version !== undefined && (typeof base.asvs_version !== 'string' || (base.asvs_version !== 'unknown' && !/^\d+\.\d+\.\d+$/.test(base.asvs_version)))) {
    errors.push('asvs_version: must be a semantic version such as 5.0.0, or unknown');
  }
  if (base.cvss_version !== undefined && !oneOf(CVSS_VERSIONS, base.cvss_version)) {
    errors.push(`cvss_version: must be one of ${CVSS_VERSIONS.join(', ')}`);
  }

  if (errors.length > 0) {
    throw new FindingsValidationError(errors);
  }

  const warnings = [...legacyMissing].map(
    (field) => `${field} not recorded on legacy finding(s); rendered as "not recorded"`
  );
  warnings.push(...cvssWarnings);
  const migratedCount = scored.filter((result) => result?.migrated).length;
  if (migratedCount > 0) {
    warnings.push(`cvssScore held a CVSS 4.0 vector on ${migratedCount} finding(s); read as cvssVector and scored`);
  }

  // Copies, so the parsed input is never changed; a scored 4.0 finding carries its vector and computed score.
  const findings = (base.findings as FindingItem[]).map((finding, index): FindingItem => {
    const result = scored[index];
    return result ? { ...finding, cvssVector: result.vector, cvssScore: result.score } : { ...finding };
  });

  const report: FindingsReport = {
    ...(base as Omit<FindingsReport, 'findings'>),
    findings,
    coverage: base.coverage as CoverageEntry[] | undefined,
    coverage_complete: completeness.complete,
    coverage_caveats: completeness.caveats,
  };

  return { report, warnings };
}
