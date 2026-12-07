import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateSeverityGate, parseSeverityThreshold } from '../core/gate.js';
import { FINDING_SEVERITIES } from '../core/schema.js';
import type { FindingItem, FindingsReport, FindingSeverity } from '../core/types.js';

const finding = (severity: string, extra: Partial<FindingItem> = {}): FindingItem =>
  ({ id: `SEC-${severity}`, title: 't', severity, category: 'A01', description: 'd', ...extra }) as FindingItem;

const report = (findings: FindingItem[], extra: Partial<FindingsReport> = {}): FindingsReport => ({
  findings,
  coverage_complete: true,
  ...extra,
});

describe('parseSeverityThreshold', () => {
  it('accepts every severity in any case', () => {
    for (const severity of FINDING_SEVERITIES) {
      expect(parseSeverityThreshold(severity)).toBe(severity);
      expect(parseSeverityThreshold(severity.toLowerCase())).toBe(severity);
    }
    expect(parseSeverityThreshold('High')).toBe('HIGH');
  });

  it('rejects anything else, with no fallback', () => {
    for (const value of ['severe', '', '--output', ' high', 'none']) {
      expect(parseSeverityThreshold(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});

describe('evaluateSeverityGate', () => {
  it('fails on a finding at the threshold and lists only severities at or above it', () => {
    const result = evaluateSeverityGate(report([finding('HIGH'), finding('LOW')]), 'HIGH');
    expect(result.failed).toBe(true);
    expect(result.atOrAbove).toBe(1);
    expect(result.bySeverity).toEqual({ HIGH: 1 });
  });

  it('fails on a finding above the threshold', () => {
    const result = evaluateSeverityGate(report([finding('CRITICAL')]), 'MEDIUM');
    expect(result.failed).toBe(true);
    expect(result.bySeverity).toEqual({ CRITICAL: 1 });
  });

  it('passes when every finding is below the threshold', () => {
    const result = evaluateSeverityGate(report([finding('MEDIUM'), finding('LOW'), finding('INFORMATIONAL')]), 'HIGH');
    expect(result.failed).toBe(false);
    expect(result.atOrAbove).toBe(0);
    expect(result.bySeverity).toEqual({});
  });

  it('counts a lower-case finding severity', () => {
    expect(evaluateSeverityGate(report([finding('high')]), 'HIGH').failed).toBe(true);
  });

  it('counts a finding whatever its verification status', () => {
    const result = evaluateSeverityGate(report([finding('HIGH', { verificationStatus: 'FALSE_POSITIVE' })]), 'HIGH');
    expect(result.failed).toBe(true);
  });

  it('treats informational as any finding', () => {
    const all: FindingSeverity[] = [...FINDING_SEVERITIES];
    expect(evaluateSeverityGate(report(all.map((s) => finding(s))), 'INFORMATIONAL').atOrAbove).toBe(5);
  });

  it('counts needs_follow_up coverage and reports incomplete coverage', () => {
    const result = evaluateSeverityGate(
      report([], {
        coverage_complete: false,
        coverage: [
          { surface: 'a', riskArea: 'r', outcome: 'needs_follow_up', evidence: 'e' },
          { surface: 'b', riskArea: 'r', outcome: 'needs_follow_up', evidence: 'e' },
          { surface: 'c', riskArea: 'r', outcome: 'ruled_out', evidence: 'e' },
        ],
      }),
      'HIGH'
    );
    expect(result.failed).toBe(false);
    expect(result.followUps).toBe(2);
    expect(result.coverageIncomplete).toBe(true);
  });

  it('reports complete coverage with no follow-ups', () => {
    const result = evaluateSeverityGate(report([]), 'LOW');
    expect(result.followUps).toBe(0);
    expect(result.coverageIncomplete).toBe(false);
  });
});

describe('CLI reference documents the gate', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const reference = fs.readFileSync(path.join(root, 'docs/cli-reference.md'), 'utf8');

  it('documents --fail-on and an exit-code section with codes 0, 1, and 2', () => {
    expect(reference).toContain('--fail-on');
    const start = reference.indexOf('\n## Exit codes\n');
    expect(start, 'has an ## Exit codes section').toBeGreaterThan(-1);
    const rest = reference.slice(start + 1);
    const section = rest.slice(0, rest.indexOf('\n## ', 1) === -1 ? undefined : rest.indexOf('\n## ', 1));
    for (const code of ['`0`', '`1`', '`2`']) expect(section).toContain(code);
    expect(section).toContain('--fail-on');
  });
});
