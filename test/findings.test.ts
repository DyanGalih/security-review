import { describe, it, expect, vi } from 'vitest';
import { FindingsValidationError, parseFindingsReport, resolveCompleteness } from '../core/findings.js';
import { generateMarkdownReport } from '../core/generator.js';
import { COMPLETENESS_NOT_RECORDED } from '../core/schema.js';

const fullFinding = {
  id: 'SEC-001',
  title: 'SQL injection in search',
  severity: 'HIGH',
  category: 'A05:Injection',
  description: 'Concatenated query.',
  confidence: 'medium',
  confidenceRationale: 'static-only trace; service could not be run',
  counterevidence: 'No parameterisation or allow-list found on this path.',
  severityChangeConditions: 'Proof the route is unauthenticated would raise this to critical.',
};

const legacyFinding = {
  id: 'SEC-002',
  title: 'Missing auth header check',
  severity: 'HIGH',
  category: 'A01:Broken Access Control',
  description: 'Admin route without middleware.',
};

function errorsOf(raw: unknown): string[] {
  try {
    parseFindingsReport(JSON.stringify(raw));
  } catch (err: unknown) {
    if (err instanceof FindingsValidationError) return err.errors;
    throw err;
  }
  return [];
}

describe('parseFindingsReport', () => {
  it('accepts a full finding and an array input', () => {
    const { report, warnings } = parseFindingsReport(JSON.stringify([fullFinding]));
    expect(report.findings).toHaveLength(1);
    expect(warnings).toEqual([]);
  });

  it('rejects medium confidence without a rationale, naming the finding and field', () => {
    const errors = errorsOf({ findings: [{ ...fullFinding, confidenceRationale: undefined }] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('SEC-001');
    expect(errors[0]).toContain('confidenceRationale');
  });

  it('accepts high confidence without a rationale', () => {
    const { report } = parseFindingsReport(
      JSON.stringify([{ ...fullFinding, confidence: 'high', confidenceRationale: undefined }])
    );
    expect(report.findings[0].confidence).toBe('high');
  });

  it('rejects missing or blank counterevidence', () => {
    expect(errorsOf([{ ...fullFinding, counterevidence: '   ' }])[0]).toContain('counterevidence');
    expect(errorsOf([{ ...fullFinding, counterevidence: undefined }])[0]).toContain('counterevidence');
  });

  it('treats a finding with none of the closure fields as legacy, with one warning per field class', () => {
    const { report, warnings } = parseFindingsReport(JSON.stringify([legacyFinding, legacyFinding]));
    expect(report.findings).toHaveLength(2);
    expect(warnings).toHaveLength(4);
    expect(warnings.some((w) => w.startsWith('confidence '))).toBe(true);
    expect(warnings.some((w) => w.startsWith('counterevidence '))).toBe(true);
  });

  it('does not treat a partially filled finding as legacy', () => {
    const errors = errorsOf([{ ...legacyFinding, confidence: 'medium' }]);
    expect(errors.some((e) => e.includes('confidenceRationale'))).toBe(true);
    expect(errors.some((e) => e.includes('counterevidence'))).toBe(true);
    expect(errors.some((e) => e.includes('severityChangeConditions'))).toBe(true);
  });

  it('reports a null entry as an error instead of throwing a TypeError', () => {
    const errors = errorsOf({ findings: [null] });
    expect(errors).toEqual(['findings[0]: must be an object']);
  });

  it('rejects findings missing required core fields (id, title, severity, category, description)', () => {
    const errors = errorsOf({ findings: [{}] });
    expect(errors).toContain('findings[0]: id is required');
    expect(errors).toContain('findings[0]: title is required');
    expect(errors).toContain('findings[0]: severity must be one of CRITICAL, HIGH, MEDIUM, LOW, INFORMATIONAL');
    expect(errors).toContain('findings[0]: category is required');
    expect(errors).toContain('findings[0]: description is required');
  });

  it('rejects an invalid verificationStatus', () => {
    expect(errorsOf([{ ...fullFinding, verificationStatus: 'MAYBE' }])[0]).toContain('verificationStatus');
  });

  it('requires a version when a finding includes a CVSS score and preserves supported versions', () => {
    expect(errorsOf([{ ...fullFinding, cvssScore: '8.5' }]).some(error => error.includes('cvssVersion is required when cvssScore or cvssVector is present'))).toBe(true);
    expect(errorsOf([{ ...fullFinding, cvssScore: '8.5', cvssVersion: '5.0' }])[0]).toContain('cvssVersion');
    const { report } = parseFindingsReport(JSON.stringify([{ ...fullFinding, cvssScore: '8.5', cvssVersion: '4.0' }]));
    expect(report.findings[0].cvssVersion).toBe('4.0');
  });

  it('accepts the verification FIX_SUGGESTION status through the shared loader', () => {
    const { report } = parseFindingsReport(JSON.stringify([
      { ...fullFinding, verificationStatus: 'FIX_SUGGESTION' },
    ]));
    expect(report.findings[0].verificationStatus).toBe('FIX_SUGGESTION');
  });

  it('validates coverage entries', () => {
    const ruledOut = errorsOf({
      findings: [],
      coverage: [{ surface: 'POST /login', riskArea: 'auth bypass', outcome: 'ruled_out' }],
    });
    expect(ruledOut).toHaveLength(1);
    expect(ruledOut[0]).toContain('POST /login');
    expect(ruledOut[0]).toContain('evidence');

    const unknown = errorsOf({
      findings: [],
      coverage: [{ surface: 'x', riskArea: 'y', outcome: 'skipped' }],
    });
    expect(unknown[0]).toContain('reported, ruled_out, no_issue_found, not_applicable, needs_follow_up');
  });

  it('defaults absent completeness to false with the standard caveat', () => {
    const { report } = parseFindingsReport(JSON.stringify({ findings: [] }));
    expect(report.coverage_complete).toBe(false);
    expect(report.coverage_caveats).toEqual([COMPLETENESS_NOT_RECORDED]);
  });

  it('rejects coverage_complete false with empty caveats', () => {
    const errors = errorsOf({ findings: [], coverage_complete: false, coverage_caveats: [] });
    expect(errors[0]).toContain('coverage_caveats');
  });

  it('rejects an unknown report-level review_type', () => {
    expect(errorsOf({ findings: [], review_type: 'remediation' })[0]).toContain('review_type');
    expect(parseFindingsReport(JSON.stringify({ findings: [], review_type: 'verify' })).report.review_type).toBe('verify');
  });

  it('rejects an invalid report-level overall_risk', () => {
    expect(errorsOf({ findings: [], overall_risk: 'UNKNOWN' })[0]).toContain('overall_risk');
  });

  it('validates finding-level taxonomy identifiers (cwe, asvs, mitre)', () => {
    expect(errorsOf([{ ...fullFinding, cwe: 'invalid' }])[0]).toContain('cwe must match CWE pattern');
    expect(errorsOf([{ ...fullFinding, asvs: 'ASVS 2.1.1' }])[0]).toContain('asvs must match ASVS requirement pattern');
    expect(errorsOf([{ ...fullFinding, mitre: 'T-1190' }])[0]).toContain('mitre must match MITRE ATT&CK technique pattern');

    // Valid formats should pass without error (including descriptive CWE)
    const { report } = parseFindingsReport(JSON.stringify([{
      ...fullFinding,
      cwe: 'CWE-89: SQL Injection',
      asvs: 'v2.1.1',
      mitre: 'T1190',
    }]));
    expect(report.findings[0].cwe).toBe('CWE-89: SQL Injection');
    expect(report.findings[0].asvs).toBe('v2.1.1');
    expect(report.findings[0].mitre).toBe('T1190');
  });

  it('validates report-level taxonomy and frontmatter metadata', () => {
    expect(errorsOf({ findings: [], asvs_requirements: 'not-an-array' })).toContain('asvs_requirements: must be an array');
    expect(errorsOf({ findings: [], asvs_requirements: ['invalid-asvs'] })[0]).toContain('does not match ASVS pattern');
    expect(errorsOf({ findings: [], mitre_techniques: ['T-1190'] })[0]).toContain('does not match MITRE ATT&CK pattern');
    expect(errorsOf({ findings: [], cwe_ids: ['89'] })[0]).toContain('does not match CWE pattern');
    expect(errorsOf({ findings: [], assessment_narrative: 123 })).toContain('assessment_narrative: must be a string');
    expect(errorsOf({ findings: [], untracked_files_included: 'yes' })).toContain('untracked_files_included: must be a boolean');
    expect(errorsOf({ findings: [], working_tree_state: 'invalid-state' })).toContain('working_tree_state: must be one of clean, dirty, unknown');
    expect(errorsOf({ findings: [], reviewed_commit: 12345 })).toContain('reviewed_commit: must be a string');
    expect(errorsOf({ findings: [], reviewed_branch: 12345 })).toContain('reviewed_branch: must be a string');
    expect(errorsOf({ findings: [], commit_or_branch: 12345 })).toContain('commit_or_branch: must be a string');
    expect(errorsOf({ findings: [], asvs_version: '5.0' })).toContain('asvs_version: must be a semantic version such as 5.0.0, or unknown');
    expect(errorsOf({ findings: [], cvss_version: '2.0' })).toContain('cvss_version: must be one of 3.1, 4.0');
  });

  it('rejects malformed JSON and non-report shapes', () => {
    expect(() => parseFindingsReport('{')).toThrow(FindingsValidationError);
    expect(() => parseFindingsReport('42')).toThrow(FindingsValidationError);
    expect(errorsOf({ findings: 'nope' })).toEqual(['findings: must be an array']);
  });
});

describe('resolveCompleteness', () => {
  it('passes through a complete report', () => {
    expect(resolveCompleteness({ coverage_complete: true })).toEqual({ complete: true, caveats: [] });
  });

  it('flags a non-boolean value', () => {
    expect(resolveCompleteness({ coverage_complete: 'yes' }).error).toContain('coverage_complete');
  });
});

const gates = (overrides: Record<string, unknown> = {}) => ({
  applicability: { status: 'reasoned', note: 'applies at the named lines' },
  securityClosure: { status: 'reasoned', note: 'query is parameterised' },
  bypassReview: { status: 'reasoned', note: 'array input and sibling search route checked' },
  preservedBehavior: { status: 'reasoned', note: 'callers pass strings only' },
  repositoryChecks: { status: 'not_done', note: 'run npm test' },
  ...overrides,
});
const record = (overrides: Record<string, unknown> = {}) => ({
  invariant: 'User input never becomes SQL syntax.',
  gates: gates(overrides),
});
const fixed = { ...fullFinding, proposedFix: 'db.query(sql, [id]);' };

describe('fixVerification loader rules', () => {
  it('accepts a complete record beside a proposed fix', () => {
    expect(errorsOf([{ ...fixed, fixVerification: record() }])).toEqual([]);
  });

  it('rejects a reasoned gate without a note, naming the gate', () => {
    const errors = errorsOf([{ ...fixed, fixVerification: record({ bypassReview: { status: 'reasoned' } }) }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('SEC-001');
    expect(errors[0]).toContain('bypassReview');
  });

  it('accepts an executed gate with a note in a verify or export report', () => {
    const executed = record({ repositoryChecks: { status: 'executed', note: 'npm test: 120 passed' } });
    for (const reviewType of ['verify', 'export']) {
      expect(errorsOf({ review_type: reviewType, findings: [{ ...fixed, fixVerification: executed }] })).toEqual([]);
    }
  });

  it('rejects an executed gate in a report that cannot run checks, or with no review type', () => {
    const executed = record({ securityClosure: { status: 'executed', note: 'ran it' } });
    for (const raw of [
      { review_type: 'audit', findings: [{ ...fixed, fixVerification: executed }] },
      { review_type: 'branch', findings: [{ ...fixed, fixVerification: executed }] },
      [{ ...fixed, fixVerification: executed }],
    ]) {
      expect(errorsOf(raw)).toEqual([expect.stringContaining('securityClosure is executed, but only a verify or export report')]);
    }
  });

  it('requires a note on every gate, including executed', () => {
    for (const note of [undefined, null, '  ']) {
      const errors = errorsOf({ review_type: 'verify', findings: [{ ...fixed, fixVerification: record({ repositoryChecks: { status: 'executed', note } }) }] });
      expect(errors).toEqual([expect.stringContaining('repositoryChecks.note is required')]);
    }
    const errors = errorsOf({ review_type: 'verify', findings: [{ ...fixed, fixVerification: record({ repositoryChecks: { status: 'executed', note: 5 } }) }] });
    expect(errors).toEqual([expect.stringContaining('repositoryChecks.note must be a string')]);
  });

  it('rejects a proposed fix that is not a string instead of dropping it', () => {
    const errors = errorsOf([{ ...fullFinding, proposedFix: ['patch'] }]);
    expect(errors).toEqual([expect.stringContaining('proposedFix must be a string')]);
  });

  it('rejects a null or array record', () => {
    for (const value of [null, []]) {
      expect(errorsOf([{ ...fixed, fixVerification: value }])).toEqual([expect.stringContaining('fixVerification must be an object')]);
    }
  });

  it('rejects a missing gate, naming it', () => {
    const errors = errorsOf([{ ...fixed, fixVerification: record({ repositoryChecks: undefined }) }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('repositoryChecks');
  });

  it('rejects an unknown gate key', () => {
    const errors = errorsOf([{ ...fixed, fixVerification: record({ vibes: { status: 'reasoned', note: 'n' } }) }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('vibes');
  });

  it('rejects unknown keys on the record and on a gate entry', () => {
    const extraOnRecord = errorsOf([{ ...fixed, fixVerification: { ...record(), approvedBy: 'me' } }]);
    expect(extraOnRecord).toEqual([expect.stringContaining('approvedBy')]);
    const extraOnGate = errorsOf([
      { ...fixed, fixVerification: record({ applicability: { status: 'reasoned', note: 'n', status2: 'failed' } }) },
    ]);
    expect(extraOnGate).toEqual([expect.stringContaining('status2')]);
  });

  it('rejects a record that is not an object', () => {
    const errors = errorsOf([{ ...fixed, fixVerification: 'looks fine' }]);
    expect(errors).toEqual([expect.stringContaining('fixVerification must be an object')]);
  });

  it('rejects a record without an invariant', () => {
    const errors = errorsOf([{ ...fixed, fixVerification: { gates: gates() } }]);
    expect(errors).toEqual([expect.stringContaining('fixVerification.invariant')]);
  });

  it('rejects a gate with an invalid status', () => {
    const errors = errorsOf([{ ...fixed, fixVerification: record({ applicability: { status: 'passed', note: 'n' } }) }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('applicability');
  });

  it('rejects a proposed fix without a record, naming the field', () => {
    const errors = errorsOf([fixed]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('SEC-001');
    expect(errors[0]).toContain('fixVerification');
  });

  it('accepts a finding with no proposed fix and no record', () => {
    expect(errorsOf([fullFinding])).toEqual([]);
  });

  it('treats an empty, whitespace-only, or null proposedFix as no proposed fix', () => {
    for (const value of ['', '   ', null]) {
      expect(errorsOf([{ ...fullFinding, proposedFix: value }])).toEqual([]);
    }
  });

  it('rejects a proposed fix whose security closure was not done', () => {
    const errors = errorsOf([
      { ...fixed, fixVerification: record({ securityClosure: { status: 'not_done', note: 'could not trace' } }) },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('securityClosure');
  });

  it('rejects a proposed fix beside a failed gate, naming the gate', () => {
    const errors = errorsOf([
      { ...fixed, fixVerification: record({ preservedBehavior: { status: 'failed', note: 'breaks export' } }) },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('preservedBehavior');
  });

  it('accepts a withheld fix: a record with a failed gate and no proposed fix', () => {
    const withheld = { ...fullFinding, fixVerification: record({ bypassReview: { status: 'failed', note: 'array input' } }) };
    expect(errorsOf([withheld])).toEqual([]);
  });

  it('applies the required-gates rule to a legacy finding that carries a record', () => {
    const legacy = {
      ...legacyFinding,
      proposedFix: 'app.use(requireAuth);',
      fixVerification: record({ applicability: { status: 'not_done', note: 'n' }, securityClosure: { status: 'not_done', note: 'n' } }),
    };
    const errors = errorsOf([legacy]);
    expect(errors).toHaveLength(2);
    expect(errors.join('\n')).toContain('applicability');
    expect(errors.join('\n')).toContain('securityClosure');
  });

  it('accepts a legacy finding with a proposed fix and warns once about fixVerification', () => {
    const legacy = { ...legacyFinding, proposedFix: 'app.use(requireAuth);' };
    const { warnings } = parseFindingsReport(JSON.stringify([legacy, { ...legacy, id: 'SEC-003' }]));
    expect(warnings.filter((w) => w.includes('fixVerification'))).toHaveLength(1);
  });

  it('still rejects a legacy finding whose proposed fix sits beside a failed gate', () => {
    const legacy = {
      ...legacyFinding,
      proposedFix: 'app.use(requireAuth);',
      fixVerification: record({ securityClosure: { status: 'failed', note: 'route mounted earlier' } }),
    };
    expect(errorsOf([legacy])).toEqual([expect.stringContaining('securityClosure')]);
  });
});

const V93 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N';
const V53 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N';
const V100 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H';
const criticalFinding = { ...fullFinding, severity: 'CRITICAL' };

describe('parseFindingsReport CVSS vectors', () => {
  it('accepts a 4.0 vector with its version', () => {
    const { report } = parseFindingsReport(JSON.stringify([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: V93 }]));
    expect(report.findings[0].cvssVector).toBe(V93);
  });

  it('rejects a vector whose prefix does not match cvssVersion, naming the finding', () => {
    const errors = errorsOf([{ ...criticalFinding, cvssVersion: '3.1', cvssVector: V93 }]);
    expect(errors).toEqual(['findings[0] (SEC-001): cvssVector must start with CVSS:<version>/ to match cvssVersion']);
  });

  it('rejects a vector without a version', () => {
    expect(errorsOf([{ ...criticalFinding, cvssVector: V93 }])).toContain(
      'findings[0] (SEC-001): cvssVersion is required when cvssScore or cvssVector is present'
    );
  });

  it('rejects an empty or non-string vector', () => {
    expect(errorsOf([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: '  ' }])[0]).toContain('cvssVector must be a non-empty string');
    expect(errorsOf([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: 93 }])[0]).toContain('cvssVector must be a non-empty string');
  });

  it('fills in the computed score for a 4.0 vector', () => {
    const { report, warnings } = parseFindingsReport(JSON.stringify([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: V93 }]));
    expect(report.findings[0].cvssScore).toBe('9.3');
    expect(warnings).toEqual([]);
  });

  it('rejects an invalid 4.0 vector, naming the finding without repeating the vector', () => {
    const broken = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N';
    const errors = errorsOf([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: broken }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('findings[0] (SEC-001): cvssVector is not a valid CVSS 4.0 vector');
    expect(errors[0]).not.toContain(broken);
    expect(errors[0]).not.toContain('AV:N');
  });

  it('rejects a supplied score that differs from the computed one, naming both', () => {
    const errors = errorsOf([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: V93, cvssScore: '9.8' }]);
    expect(errors).toEqual(['findings[0] (SEC-001): cvssScore 9.8 does not match 9.3 computed from cvssVector']);
  });

  it('accepts a supplied score that matches the computed one', () => {
    const { report } = parseFindingsReport(JSON.stringify([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: V93, cvssScore: '9.3' }]));
    expect(report.findings[0].cvssScore).toBe('9.3');
  });

  it('matches a supplied score numerically, so 10 matches a computed 10.0', () => {
    const { report } = parseFindingsReport(JSON.stringify([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: V100, cvssScore: '10' }]));
    expect(report.findings[0].cvssScore).toBe('10.0');
  });

  it('shows a non-numeric supplied score as (not a number)', () => {
    const errors = errorsOf([{ ...criticalFinding, cvssVersion: '4.0', cvssVector: V93, cvssScore: '9.3 (Critical, CVSS-B)' }]);
    expect(errors).toEqual(['findings[0] (SEC-001): cvssScore (not a number) does not match 9.3 computed from cvssVector']);
  });

  it('leaves a malformed vector in cvssScore unchanged with no error', () => {
    const malformed = 'CVSS:4.0/AV:N/AC:L';
    const { report, warnings } = parseFindingsReport(JSON.stringify([{ ...criticalFinding, cvssVersion: '4.0', cvssScore: malformed }]));
    expect(report.findings[0].cvssScore).toBe(malformed);
    expect(report.findings[0].cvssVector).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('rejects a rating above the severity, naming the finding, rating, and severity', () => {
    const errors = errorsOf([{ ...fullFinding, severity: 'MEDIUM', cvssVersion: '4.0', cvssVector: V93 }]);
    expect(errors).toEqual(['findings[0] (SEC-001): CVSS 4.0 rating Critical is above severity MEDIUM']);
  });

  it('warns when the rating is below the severity', () => {
    const { report, warnings } = parseFindingsReport(JSON.stringify([{ ...fullFinding, severity: 'HIGH', cvssVersion: '4.0', cvssVector: V53 }]));
    expect(report.findings[0].cvssScore).toBe('5.3');
    expect(warnings).toEqual(['findings[0] (SEC-001): CVSS 4.0 rating Medium is below severity HIGH']);
  });

  it('preserves a 3.1 score and vector unchanged with no warning', () => {
    const vector = 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H';
    const { report, warnings } = parseFindingsReport(JSON.stringify([{ ...fullFinding, cvssVersion: '3.1', cvssScore: '9.8', cvssVector: vector }]));
    expect(report.findings[0].cvssScore).toBe('9.8');
    expect(report.findings[0].cvssVector).toBe(vector);
    expect(warnings).toEqual([]);
  });

  it('migrates a 4.0 vector stored in cvssScore, with one warning for the report', () => {
    const migrated = { ...criticalFinding, cvssVersion: '4.0', cvssScore: V93 };
    const { report, warnings } = parseFindingsReport(JSON.stringify([migrated, { ...migrated, id: 'SEC-002' }]));
    for (const finding of report.findings) {
      expect(finding.cvssVector).toBe(V93);
      expect(finding.cvssScore).toBe('9.3');
    }
    expect(warnings).toEqual(['cvssScore held a CVSS 4.0 vector on 2 finding(s); read as cvssVector and scored']);
  });

  it('keeps a plain 4.0 score without a vector unchanged, with no warning', () => {
    const { report, warnings } = parseFindingsReport(JSON.stringify([{ ...fullFinding, cvssVersion: '4.0', cvssScore: '7.5' }]));
    expect(report.findings[0].cvssScore).toBe('7.5');
    expect(report.findings[0].cvssVector).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('leaves the input unchanged and returns findings as copies', () => {
    const raw = JSON.stringify([{ ...criticalFinding, cvssVersion: '4.0', cvssScore: V93 }]);
    const parseSpy = vi.spyOn(JSON, 'parse');
    let parsed: unknown;
    let first: Record<string, unknown>;
    try {
      first = parseFindingsReport(raw).report.findings[0] as unknown as Record<string, unknown>;
      parsed = parseSpy.mock.results.find((result) => Array.isArray(result.value))?.value;
    } finally {
      parseSpy.mockRestore();
    }
    const parsedFinding = (parsed as Record<string, unknown>[])[0];
    expect(parsedFinding.cvssScore).toBe(V93);
    expect(parsedFinding).not.toHaveProperty('cvssVector');
    expect(first).not.toBe(parsedFinding);
    expect(first.cvssScore).toBe('9.3');
    expect(first.cvssVector).toBe(V93);
  });
});

describe('redTest and bypassMatrix validation', () => {
  const validMatrix = [
    { axis: 'encoding-normalization', payloadRef: 'A05#url-encoded-sqli', expected: 'rejected', result: 'blocked', evidence: 'vitest passed' },
    { axis: 'encoding-normalization', payloadRef: 'A05#double-encoded-sqli', expected: 'rejected', result: 'blocked', evidence: 'vitest passed' },
    { axis: 'type-structure', payloadRef: 'A05#array-param', expected: 'rejected', result: 'blocked', evidence: 'vitest passed' },
    { axis: 'parser-differential', payloadRef: 'A05#inline-comment', expected: 'rejected', result: 'blocked', evidence: 'vitest passed' },
    { axis: 'boundary-length', payloadRef: 'A05#overlong-query', expected: 'rejected', result: 'blocked', evidence: 'vitest passed' },
  ];

  const validFixVerification = {
    invariant: 'All query parameters are bound via prepared statements.',
    gates: {
      applicability: { status: 'executed', note: 'patch applied cleanly' },
      securityClosure: { status: 'executed', note: 'red test passed post-fix' },
      bypassReview: { status: 'executed', note: '5 variants across 4 axes blocked' },
      preservedBehavior: { status: 'executed', note: 'search tests pass' },
      repositoryChecks: { status: 'executed', note: 'npm test pass' },
    },
    bypassMatrix: validMatrix,
  };

  it('accepts complete redTest and bypassMatrix and renders them in Markdown (S1)', () => {
    const finding = {
      ...fullFinding,
      confidence: 'high',
      confidenceRationale: undefined,
      proposedFix: 'db.query("SELECT * FROM items WHERE q = ?", [q])',
      redTest: { path: 'tests/security/sqli.test.ts', preFixResult: 'failed', postFixResult: 'passed' },
      fixVerification: {
        ...validFixVerification,
        bypassMatrix: [
          ...validMatrix.map((entry, idx) => (idx === 0 ? { ...entry, executionStatus: 'executed' as const } : entry)),
          {
            axis: 'verb-route' as const,
            payloadRef: 'A05#method-override',
            expected: 'not applicable',
            result: 'not_applicable' as const,
            evidence: 'CLI command has no HTTP verb surface',
            executionStatus: 'reasoned' as const,
            reason: 'CLI-only entrypoint',
          },
        ],
      },
    };
    const { report } = parseFindingsReport(JSON.stringify({ review_type: 'verify', findings: [finding] }));
    const md = generateMarkdownReport(report);
    expect(md).toContain('**Red Test:** `tests/security/sqli.test.ts` (pre-fix: failed, post-fix: passed)');
    expect(md).toContain('**Bypass Matrix:**');
    expect(md).toContain('encoding-normalization');
    expect(md).toContain('executed');
    expect(md).toContain('reasoned');
    expect(md).toContain('CLI-only entrypoint');
  });

  it('rejects a redTest that never failed before the fix (S2)', () => {
    const errors = errorsOf({
      review_type: 'verify',
      findings: [{ ...fullFinding, redTest: { path: 'tests/security/sqli.test.ts', preFixResult: 'passed', postFixResult: 'passed' } }],
    });
    expect(errors.some((e) => e.includes('redTest.preFixResult must be failed'))).toBe(true);
  });

  it('rejects bypassMatrix with fewer than 3 distinct axes or 5 variants (S3)', () => {
    const tooFewAxes = errorsOf({
      review_type: 'verify',
      findings: [
        {
          ...fullFinding,
          fixVerification: {
            ...validFixVerification,
            bypassMatrix: validMatrix.slice(0, 4).map((e) => ({ ...e, axis: 'encoding-normalization' })),
          },
        },
      ],
    });
    expect(tooFewAxes.some((e) => e.includes('at least 3 distinct applicable axes'))).toBe(true);
    expect(tooFewAxes.some((e) => e.includes('at least 5 applicable variants'))).toBe(true);
  });

  it('rejects exploited bypassMatrix variant unless bypassReview failed and proposedFix is withheld (S4)', () => {
    const errors = errorsOf({
      review_type: 'verify',
      findings: [
        {
          ...fullFinding,
          proposedFix: 'still-present',
          fixVerification: {
            ...validFixVerification,
            bypassMatrix: [...validMatrix.slice(0, 4), { ...validMatrix[4], result: 'exploited' }],
          },
        },
      ],
    });
    expect(errors.some((e) => e.includes('bypassReview must be failed'))).toBe(true);
    expect(errors.some((e) => e.includes('proposedFix must be withheld'))).toBe(true);
  });

  it('requires reason for not_applicable axis and excludes it from applicable counts (S5)', () => {
    const errors = errorsOf({
      review_type: 'verify',
      findings: [
        {
          ...fullFinding,
          fixVerification: {
            ...validFixVerification,
            bypassMatrix: [
              validMatrix[0],
              validMatrix[1],
              validMatrix[2],
              { ...validMatrix[3], result: 'not_applicable' },
              { ...validMatrix[4], axis: 'type-structure' },
            ],
          },
        },
      ],
    });
    expect(errors.some((e) => e.includes('reason is required when result is not_applicable'))).toBe(true);
    expect(errors.some((e) => e.includes('at least 3 distinct applicable axes'))).toBe(true);
    expect(errors.some((e) => e.includes('at least 5 applicable variants'))).toBe(true);
  });

  it('rejects executed bypassMatrix evidence outside verify/export review_type (S6)', () => {
    const errors = errorsOf({
      review_type: 'branch',
      findings: [
        {
          ...fullFinding,
          fixVerification: {
            ...validFixVerification,
            gates: {
              ...validFixVerification.gates,
              applicability: { status: 'reasoned', note: 'ok' },
              securityClosure: { status: 'reasoned', note: 'ok' },
              bypassReview: { status: 'reasoned', note: 'ok' },
              preservedBehavior: { status: 'reasoned', note: 'ok' },
              repositoryChecks: { status: 'reasoned', note: 'ok' },
            },
            bypassMatrix: validMatrix.map((e, idx) => (idx === 0 ? { ...e, executionStatus: 'executed' } : e)),
          },
        },
      ],
    });
    expect(errors.some((e) => e.includes('only a verify or export report may record executed'))).toBe(true);
  });

  it('keeps legacy findings without redTest or bypassMatrix valid (S7)', () => {
    const { report } = parseFindingsReport(JSON.stringify([legacyFinding]));
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].redTest).toBeUndefined();
  });
});
