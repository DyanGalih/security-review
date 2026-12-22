import type { CONFIDENCE_LEVELS, COVERAGE_OUTCOMES, FIX_GATES, FIX_GATE_STATUSES, REVIEW_TYPES, VERIFICATION_STATUSES } from './schema.js';

export type FileSensitivity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'untracked';
  sensitivity: FileSensitivity;
  diffSnippet?: string;
  linesAdded: number;
  linesDeleted: number;
  tags: string[];
}

export interface DiffSummary {
  baseBranch?: string;
  targetBranch?: string;
  isStaged: boolean;
  totalFiles: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  files: ChangedFile[];
  estimatedTokens: number;
}

export interface SecurityEntrypoint {
  path: string;
  type: 'route' | 'auth' | 'middleware' | 'controller' | 'model' | 'config' | 'secret' | 'general';
  sensitivity: FileSensitivity;
  description?: string;
}

export interface ValidationIssue {
  field?: string;
  message: string;
  severity: 'ERROR' | 'WARNING';
}

export interface ValidationResult {
  valid: boolean;
  filePath: string;
  frontmatterPresent: boolean;
  metadata?: Record<string, unknown>;
  issues: ValidationIssue[];
}

export interface AgentContextPayload {
  format: 'markdown' | 'json';
  summary: string;
  contextHeader: string;
  content: string;
  tokenEstimate: number;
}

export type FindingSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFORMATIONAL';
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type ReviewType = (typeof REVIEW_TYPES)[number];
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];
export type CoverageOutcome = (typeof COVERAGE_OUTCOMES)[number];

/** One reviewed surface and how it closed. */
export interface CoverageEntry {
  surface: string;
  riskArea: string;
  outcome: CoverageOutcome;
  /** Required for ruled_out, not_applicable, and needs_follow_up. */
  evidence?: string;
}

export interface FindingPoc {
  type?: 'test' | 'curl' | 'script' | 'playwright' | string;
  code: string;
  reproductionSteps?: string[];
  expectedVulnerable?: string;
  expectedRemediated?: string;
}

export type FixGate = (typeof FIX_GATES)[number];
export type FixGateStatus = (typeof FIX_GATE_STATUSES)[number];
export type BypassAxis =
  | 'encoding-normalization'
  | 'type-structure'
  | 'verb-route'
  | 'principal-role'
  | 'boundary-length'
  | 'parser-differential';
export type BypassResult = 'blocked' | 'exploited' | 'not_run' | 'not_applicable';
export type RedTestResult = 'failed' | 'passed' | 'not_run';

export interface FixGateResult {
  status: FixGateStatus;
  /** Always required; for `executed`, the check that was run and its result. */
  note?: string;
}

export interface BypassMatrixEntry {
  axis: BypassAxis;
  payloadRef: string;
  expected: string;
  result: BypassResult;
  evidence: string;
  executionStatus?: 'executed' | 'reasoned';
  reason?: string;
}

export interface RedTestRecord {
  path: string;
  preFixResult: RedTestResult;
  postFixResult: RedTestResult;
  note?: string;
}

/** What was checked before a fix was proposed, or why it was withheld. */
export interface FixVerification {
  /** The security property the fix enforces, in one sentence. */
  invariant: string;
  gates: Record<FixGate, FixGateResult>;
  bypassMatrix?: BypassMatrixEntry[];
}

export interface FindingItem {
  id: string; // e.g. "TASK-SEC-001" or "SEC-001"
  title: string;
  severity: FindingSeverity;
  category: string; // e.g. "A01:Broken Access Control"
  cwe?: string; // e.g. "CWE-89"
  asvs?: string;
  mitre?: string;
  cvssScore?: string;
  cvssVector?: string;
  cvssVersion?: '3.1' | '4.0';
  file?: string;
  lineRange?: string;
  description: string;
  exploitScenario?: string;
  impact?: string;
  remediation?: string;
  proposedFix?: string;
  /** Required with `proposedFix` unless the finding is legacy; alone, it records a withheld fix. */
  fixVerification?: FixVerification;
  /** Optional red-first failing exploit test record linked to fix closure. */
  redTest?: RedTestRecord;
  verificationStatus?: VerificationStatus;
  /** Calibrated confidence. Required unless the finding is legacy (has none of the closure fields). */
  confidence?: ConfidenceLevel;
  /** Required when confidence is not high: the specific gap (for example "static-only trace"). */
  confidenceRationale?: string;
  /** The strongest case against the finding, or what was checked and found absent. */
  counterevidence?: string;
  /** The single piece of evidence that would raise or lower the severity. */
  severityChangeConditions?: string;
  poc?: FindingPoc;
}

/** Result of `report --fail-on`; computed in `core/gate.ts`. */
export interface SeverityGateResult {
  threshold: FindingSeverity;
  /** True when at least one finding is at or above the threshold. */
  failed: boolean;
  atOrAbove: number;
  /** Counts for the severities at or above the threshold only. */
  bySeverity: Partial<Record<FindingSeverity, number>>;
  /** Coverage entries with outcome `needs_follow_up`. */
  followUps: number;
  coverageIncomplete: boolean;
}

export interface FindingsReport {
  document_type?: 'security-review';
  review_type?: ReviewType;
  assessment_date?: string;
  codebase_analyzed?: string;
  total_files_analyzed?: number;
  total_findings?: number;
  overall_risk?: FindingSeverity | 'NONE';
  assessment_kind?: 'whitebox-review' | 'report-synthesis';
  assessment_narrative?: string;
  source_artifacts?: string[];
  commit_or_branch?: string;
  reviewed_commit?: string;
  reviewed_branch?: string;
  working_tree_state?: 'clean' | 'dirty' | 'unknown';
  untracked_files_included?: boolean;
  exclusions?: string[];
  unreadable_areas?: string[];
  asvs_version?: string;
  asvs_requirements?: string[];
  mitre_techniques?: string[];
  cvss_version?: '3.1' | '4.0';
  findings: FindingItem[];
  architectural_risks?: Array<{ pattern: string; description: string }>;
  confirmed_count?: number;
  false_positive_count?: number;
  mitigated_count?: number;
  accepted_risk_count?: number;
  fix_suggestion_count?: number;
  e2e_verified?: boolean;
  coverage?: CoverageEntry[];
  /** Absent means false, with the caveat "completeness not recorded". */
  coverage_complete?: boolean;
  /** Required and non-empty when coverage_complete is false. */
  coverage_caveats?: string[];
}
