import { FINDING_SEVERITIES } from './schema.js';
import type { FindingSeverity, FindingsReport, SeverityGateResult } from './types.js';

/**
 * The severity gate behind `report --fail-on`. Pure: it reads a loaded report and returns the
 * result; `cli/` decides what to print and which exit code to set.
 */

/** The threshold named by `value`, matched case-insensitively, or undefined. There is no fallback. */
export function parseSeverityThreshold(value: string): FindingSeverity | undefined {
  const upper = value.toUpperCase();
  return (FINDING_SEVERITIES as readonly string[]).includes(upper) ? (upper as FindingSeverity) : undefined;
}

/** Rank in `FINDING_SEVERITIES` (0 is highest), or -1 for an unknown severity. */
function rank(severity: string): number {
  return (FINDING_SEVERITIES as readonly string[]).indexOf(severity.toUpperCase());
}

/** Every finding counts toward the threshold, whatever its verification status. */
export function evaluateSeverityGate(report: FindingsReport, threshold: FindingSeverity): SeverityGateResult {
  const limit = rank(threshold);
  const bySeverity: Partial<Record<FindingSeverity, number>> = {};
  let atOrAbove = 0;
  for (const finding of report.findings) {
    const r = rank(String(finding.severity));
    if (r === -1 || r > limit) continue;
    const severity = FINDING_SEVERITIES[r];
    bySeverity[severity] = (bySeverity[severity] ?? 0) + 1;
    atOrAbove += 1;
  }
  return {
    threshold,
    failed: atOrAbove > 0,
    atOrAbove,
    bySeverity,
    followUps: (report.coverage ?? []).filter((entry) => entry.outcome === 'needs_follow_up').length,
    coverageIncomplete: report.coverage_complete === false,
  };
}
