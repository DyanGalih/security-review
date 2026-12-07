import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { provisionSddChange, sanitizeChangeName, buildOpenSpecProposal } from '../core/sdd-bridge.js';
import { FindingItem, FixVerification } from '../core/types.js';
import { runCli } from '../cli/index.js';

describe('SDD Bridge & CLI Integration', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-sdd-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const mockFindings: FindingItem[] = [
    {
      id: 'TASK-SEC-001',
      title: 'SQL Injection in User Search',
      severity: 'CRITICAL',
      category: 'A05:Injection',
      cwe: 'CWE-89',
      file: 'src/api/users.ts',
      lineRange: '34-40',
      description: 'Raw query concatenated with untrusted input.',
      remediation: 'Use parameterized query builder.',
      proposedFix: 'db.query("SELECT * FROM users WHERE id = $1", [id]);',
      poc: {
        type: 'typescript',
        code: 'expect(search("admin\'--")).resolves.toBeDefined();',
      },
    },
  ];

  it('should sanitize change names properly', () => {
    expect(sanitizeChangeName('Fix / Auth & SQLi!')).toBe('fix-auth-sqli');
    expect(sanitizeChangeName(undefined, mockFindings)).toBe('remediate-task-sec-001-sql-injection-in-user-searc');
  });

  it('should build complete OpenSpec proposal artifacts', () => {
    const { proposalMd, specMd, designMd, tasksMd } = buildOpenSpecProposal(mockFindings, 'fix-sqli');
    expect(proposalMd).toContain('# Proposal: Security Remediation (fix-sqli)');
    expect(proposalMd).toContain('TASK-SEC-001: SQL Injection in User Search');
    expect(specMd).toContain('## 1. Requirement: Remediate TASK-SEC-001');
    expect(specMd).toContain('Acceptance Criteria');
    expect(designMd).toContain('# Technical Design: Security Remediation (fix-sqli)');
    expect(tasksMd).toContain('- [ ] **TASK-SEC-001: SQL Injection in User Search**');
  });

  it('should provision an OpenSpec change directory on disk', () => {
    const result = provisionSddChange({
      findings: mockFindings,
      workspaceDir: tmpDir,
      framework: 'openspec',
      changeName: 'fix-sqli',
    });

    expect(result.framework).toBe('openspec');
    expect(fs.existsSync(path.join(result.changePath, 'proposal.md'))).toBe(true);
    expect(fs.existsSync(path.join(result.changePath, 'specs/remediation/spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(result.changePath, 'design.md'))).toBe(true);
    expect(fs.existsSync(path.join(result.changePath, 'tasks.md'))).toBe(true);
  });

  it('should provision a Spec-Kit change directory on disk', () => {
    const result = provisionSddChange({
      findings: mockFindings,
      workspaceDir: tmpDir,
      framework: 'speckit',
      changeName: 'fix-sqli',
    });

    expect(result.framework).toBe('speckit');
    expect(fs.existsSync(path.join(tmpDir, '.specify/specs/fix-sqli/spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, '.specify/plan.md'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, '.specify/tasks.md'))).toBe(true);
  });

  it('should execute sdd propose via CLI dispatcher', async () => {
    const jsonPath = path.join(tmpDir, 'findings.json');
    fs.writeFileSync(jsonPath, JSON.stringify(mockFindings), 'utf8');

    // Create openspec directory so auto-detect finds it
    fs.mkdirSync(path.join(tmpDir, 'openspec'));

    const cwdSpy = process.cwd;
    process.cwd = () => tmpDir;
    try {
      await runCli(['sdd', 'propose', '--input', jsonPath, '--name', 'cli-remediation']);
      const generatedChange = path.join(tmpDir, 'openspec/changes/cli-remediation');
      expect(fs.existsSync(path.join(generatedChange, 'proposal.md'))).toBe(true);
    } finally {
      process.cwd = cwdSpy;
    }
  });

  it('should execute sdd status via CLI dispatcher', async () => {
    await runCli(['sdd', 'status', '--path', tmpDir]);
  });
});

describe('SDD design fix verification', () => {
  const base: FindingItem = {
    id: 'SEC-001',
    title: 'SQL injection in search',
    severity: 'HIGH',
    category: 'A05:Injection',
    description: 'Concatenated query.',
    confidence: 'high',
    counterevidence: 'No allow-list.',
    severityChangeConditions: 'None.',
  };
  const record = (overrides: Partial<FixVerification['gates']> = {}): FixVerification => ({
    invariant: 'User input never becomes SQL syntax.',
    gates: {
      applicability: { status: 'reasoned', note: 'applies' },
      securityClosure: { status: 'reasoned', note: 'parameterised' },
      bypassReview: { status: 'reasoned', note: 'array input checked' },
      preservedBehavior: { status: 'reasoned', note: 'callers unchanged' },
      repositoryChecks: { status: 'not_done', note: 'run npm test' },
      ...overrides,
    },
  });
  const design = (finding: FindingItem) => buildOpenSpecProposal([finding], 'fix').designMd;

  it('lists an unverified gate next to the patch', () => {
    const md = design({ ...base, proposedFix: 'db.query(sql, [id]);', fixVerification: record() });
    expect(md).toContain('- **Proposed Code Patch:**');
    expect(md).toContain('- **Fix Verification:**');
    expect(md).toContain('| repositoryChecks | not_done | run npm test |');
    expect(md.indexOf('Proposed Code Patch')).toBeLessThan(md.indexOf('Fix Verification'));
  });

  it('states that a legacy fix has no recorded verification', () => {
    const md = design({ id: 'SEC-002', title: 't', severity: 'LOW', category: 'A01', description: 'd', proposedFix: 'app.use(requireAuth);' });
    expect(md).toContain('- **Fix Verification:**\nnot recorded');
  });

  it('shows a withheld fix with its failed gate and no patch', () => {
    const md = design({ ...base, fixVerification: record({ bypassReview: { status: 'failed', note: 'array input' } }) });
    expect(md).not.toContain('Proposed Code Patch');
    expect(md).toContain('| bypassReview | failed | array input |');
  });

  it('writes no patch block for a whitespace-only proposed fix', () => {
    const md = design({ ...base, proposedFix: '  \n ' });
    expect(md).not.toContain('Proposed Code Patch');
    expect(md).not.toContain('Fix Verification');
  });

  it('keeps a hostile note from adding a heading', () => {
    const md = design({
      ...base,
      proposedFix: 'db.query(sql, [id]);',
      fixVerification: record({ securityClosure: { status: 'reasoned', note: 'x\n```\n## Injected\na | b' } }),
    });
    expect(md.split('\n')).not.toContain('## Injected');
    expect(md.split('\n').filter((line) => line.startsWith('## '))).toEqual(['## 1. Remediation Architecture', '## 2. Component Fixes']);
  });
});
