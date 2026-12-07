import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../cli/index.js';

/**
 * The CLI owns exit codes; core only returns data or throws. These tests pin the contract:
 * invalid findings JSON exits 1 with each error on stderr, legacy findings warn and exit 0.
 */
describe('CLI findings loading contract', () => {
  let tmpDir: string;
  let stderr: string[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-cli-findings-'));
    stderr = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      stderr.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('report exits 1 and names the finding and field when confidence lacks a rationale', async () => {
    const input = path.join(tmpDir, 'findings.json');
    fs.writeFileSync(
      input,
      JSON.stringify([
        {
          id: 'SEC-007',
          title: 't',
          severity: 'HIGH',
          category: 'A01',
          description: 'd',
          confidence: 'medium',
          counterevidence: 'checked',
          severityChangeConditions: 'none',
        },
      ])
    );

    await expect(runCli(['report', '--input', input, '--output', path.join(tmpDir, 'out.md')])).rejects.toThrow(
      'process.exit(1)'
    );
    expect(stderr.some((line) => line.includes('SEC-007') && line.includes('confidenceRationale'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'out.md'))).toBe(false);
  });

  it('tasks and sdd propose reject the same invalid input through the shared loader', async () => {
    const input = path.join(tmpDir, 'findings.json');
    fs.writeFileSync(input, JSON.stringify({ findings: [null] }));

    await expect(runCli(['tasks', '--input', input])).rejects.toThrow('process.exit(1)');
    expect(stderr.some((line) => line.includes('[tasks error]') && line.includes('findings[0]'))).toBe(true);

    stderr.length = 0;
    await expect(runCli(['sdd', 'propose', '--input', input, '--target', tmpDir])).rejects.toThrow('process.exit(1)');
    expect(stderr.some((line) => line.includes('[sdd propose error]') && line.includes('findings[0]'))).toBe(true);
  });

  it('report renders legacy findings with one warning per absent field class and exits 0', async () => {
    const input = path.join(tmpDir, 'findings.json');
    const output = path.join(tmpDir, 'out.md');
    fs.writeFileSync(
      input,
      JSON.stringify([{ id: 'SEC-001', title: 'legacy', severity: 'LOW', category: 'A05', description: 'd' }])
    );

    await runCli(['report', '--input', input, '--output', output]);

    const warnings = stderr.filter((line) => line.startsWith('[report warning]'));
    expect(warnings).toHaveLength(4);
    expect(warnings.some((line) => line.includes('confidence not recorded'))).toBe(true);
    const rendered = fs.readFileSync(output, 'utf8');
    expect(rendered).toContain('#### Confidence\nnot recorded');
    expect(rendered).toContain('coverage_complete: false');
  });

  describe('report --fail-on', () => {
    const base = { title: 't', category: 'A01', description: 'd', confidence: 'high', counterevidence: 'c', severityChangeConditions: 's' };
    const write = (findings: unknown[], extra: Record<string, unknown> = {}) => {
      const input = path.join(tmpDir, 'findings.json');
      fs.writeFileSync(input, JSON.stringify({ findings, coverage_complete: true, ...extra }));
      return input;
    };
    const out = () => path.join(tmpDir, 'out.md');
    const gateLines = () => stderr.filter((line) => line.startsWith('[report gate]'));

    it('exits 2 after writing the report when a finding is at the threshold', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }, { id: 'SEC-2', severity: 'LOW', ...base }]);
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'high']);
      expect(process.exitCode).toBe(2);
      expect(fs.existsSync(out())).toBe(true);
      expect(gateLines()).toEqual([expect.stringContaining('FAILED --fail-on high: 1 finding(s) at or above HIGH (HIGH 1)')]);
    });

    it('exits 2 when a finding is above the threshold', async () => {
      const input = write([{ id: 'SEC-1', severity: 'CRITICAL', ...base }]);
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'medium']);
      expect(process.exitCode).toBe(2);
    });

    it('passes when every finding is below the threshold', async () => {
      const input = write([{ id: 'SEC-1', severity: 'MEDIUM', ...base }]);
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'high']);
      expect(process.exitCode).toBeUndefined();
      expect(fs.existsSync(out())).toBe(true);
      expect(gateLines()).toEqual([expect.stringContaining('passed --fail-on high: 0 finding(s) at or above HIGH')]);
    });

    it('matches the threshold case-insensitively', async () => {
      const input = write([{ id: 'SEC-1', severity: 'high', ...base }]);
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'HIGH']);
      expect(process.exitCode).toBe(2);
    });

    it('counts a finding marked FALSE_POSITIVE', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', verificationStatus: 'FALSE_POSITIVE', ...base }]);
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'high']);
      expect(process.exitCode).toBe(2);
    });

    it('still exits 1 on invalid findings, with no report and no gate line', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', title: 't', category: 'A01', description: 'd', confidence: 'medium', counterevidence: 'c', severityChangeConditions: 's' }]);
      await expect(runCli(['report', '--input', input, '--output', out(), '--fail-on', 'low'])).rejects.toThrow('process.exit(1)');
      expect(fs.existsSync(out())).toBe(false);
      expect(gateLines()).toEqual([]);
    });

    it('rejects an unknown threshold before writing anything', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      await expect(runCli(['report', '--input', input, '--output', out(), '--fail-on', 'severe'])).rejects.toThrow('process.exit(1)');
      expect(fs.existsSync(out())).toBe(false);
      expect(stderr.some((line) => ['critical', 'high', 'medium', 'low', 'informational'].every((s) => line.includes(s)))).toBe(true);
    });

    it('rejects a missing threshold value', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      await expect(runCli(['report', '--input', input, '--output', out(), '--fail-on'])).rejects.toThrow('process.exit(1)');
      expect(fs.existsSync(out())).toBe(false);
      expect(stderr.some((line) => ['critical', 'high', 'medium', 'low', 'informational'].every((s) => line.includes(s)))).toBe(true);
    });

    it('accepts the --fail-on=<severity> form', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      await runCli(['report', '--input', input, '--output', out(), '--fail-on=high']);
      expect(process.exitCode).toBe(2);
    });

    it('rejects an empty --fail-on= value', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      await expect(runCli(['report', '--input', input, '--output', out(), '--fail-on='])).rejects.toThrow('process.exit(1)');
      expect(fs.existsSync(out())).toBe(false);
    });

    it('rejects a repeated --fail-on in either form', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      for (const args of [['--fail-on', 'critical', '--fail-on', 'low'], ['--fail-on=critical', '--fail-on', 'low']]) {
        stderr.length = 0;
        await expect(runCli(['report', '--input', input, '--output', out(), ...args])).rejects.toThrow('process.exit(1)');
        expect(fs.existsSync(out())).toBe(false);
        expect(stderr.some((line) => line.includes('only once'))).toBe(true);
      }
    });

    it('treats -v, -h, and --help after --fail-on as an invalid threshold, not a global flag', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      for (const value of ['-v', '-h', '--help', '--version']) {
        await expect(runCli(['report', '--input', input, '--output', out(), '--fail-on', value]), value).rejects.toThrow('process.exit(1)');
        expect(fs.existsSync(out())).toBe(false);
      }
    });

    it('takes no help or version shortcut in a gated run, whatever position the flag is in', async () => {
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      await runCli(['report', '--input', input, '--output', path.join(tmpDir, '-v'), '--fail-on', 'high']);
      expect(process.exitCode).toBe(2);
      expect(fs.existsSync(path.join(tmpDir, '-v'))).toBe(true);

      await expect(runCli(['report', '--input', input, '--output', out(), '--fail-on', 'bogus', '-v'])).rejects.toThrow('process.exit(1)');
      expect(fs.existsSync(out())).toBe(false);
    });

    it('requires --input with --fail-on', async () => {
      fs.writeFileSync(path.join(tmpDir, 'findings.json'), JSON.stringify({ findings: [], coverage_complete: true }));
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
      await expect(runCli(['report', '--output', out(), '--fail-on', 'high'])).rejects.toThrow('process.exit(1)');
      cwd.mockRestore();
      expect(stderr.some((line) => line.includes('--fail-on requires --input'))).toBe(true);
      expect(fs.existsSync(out())).toBe(false);
    });

    it('treats an option given as the --input value as a missing input', async () => {
      await expect(runCli(['report', '--input', '--fail-on', 'high', '--output', out()])).rejects.toThrow('process.exit(1)');
      expect(stderr.some((line) => line.includes('--fail-on requires --input <file>'))).toBe(true);
      expect(fs.existsSync(out())).toBe(false);
    });

    it('rejects --fail-on on any command other than report, before help or version', async () => {
      const stdout: string[] = [];
      vi.mocked(console.log).mockImplementation((...args: unknown[]) => {
        stdout.push(args.map(String).join(' '));
      });
      for (const args of [['help', '--fail-on', 'high'], ['version', '--fail-on=high'], ['validate', '--fail-on', 'high']]) {
        await expect(runCli(args), args.join(' ')).rejects.toThrow('process.exit(1)');
      }
      expect(stderr.filter((line) => line.includes('--fail-on applies only to the report command'))).toHaveLength(3);
      expect(stdout).toEqual([]);
    });

    it('still prints help for report --help', async () => {
      await runCli(['report', '--help']);
      expect(vi.mocked(console.log).mock.calls.flat().join(' ')).toContain('Security Review CLI & Agent Toolkit');
    });

    it('is unchanged without the flag, even with a critical finding', async () => {
      const input = write([{ id: 'SEC-1', severity: 'CRITICAL', ...base }]);
      await runCli(['report', '--input', input, '--output', out()]);
      expect(process.exitCode).toBeUndefined();
      expect(fs.existsSync(out())).toBe(true);
      expect(gateLines()).toEqual([]);
    });

    it('states open follow-ups on a passing gate', async () => {
      const coverage = ['a', 'b'].map((surface) => ({ surface, riskArea: 'r', outcome: 'needs_follow_up', evidence: 'e' }));
      const input = write([{ id: 'SEC-1', severity: 'LOW', ...base }], { coverage });
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'high']);
      expect(process.exitCode).toBeUndefined();
      expect(gateLines()).toEqual([expect.stringContaining('2 coverage entries need follow-up')]);
    });

    it('states incomplete coverage', async () => {
      const input = write([], { coverage_complete: false, coverage_caveats: ['auth module not read'] });
      await runCli(['report', '--input', input, '--output', out(), '--fail-on', 'high']);
      expect(gateLines()).toEqual([expect.stringContaining('coverage incomplete')]);
    });

    it('keeps stdout to the report alone with --output -', async () => {
      const stdout: string[] = [];
      vi.mocked(console.log).mockImplementation((...args: unknown[]) => {
        stdout.push(args.map(String).join(' '));
      });
      const input = write([{ id: 'SEC-1', severity: 'HIGH', ...base }]);
      await runCli(['report', '--input', input, '--output', '-', '--fail-on', 'high']);
      expect(process.exitCode).toBe(2);
      expect(stdout).toHaveLength(1);
      expect(stdout[0]).toMatch(/^---\n/);
      expect(stdout[0]).not.toContain('[report gate]');
      expect(gateLines()).toHaveLength(1);
    });
  });

  it('report, tasks and sdd propose exit 1 and name fixVerification for a proposed fix with no record', async () => {
    const input = path.join(tmpDir, 'findings.json');
    fs.writeFileSync(
      input,
      JSON.stringify([
        {
          id: 'SEC-009',
          title: 't',
          severity: 'HIGH',
          category: 'A01',
          description: 'd',
          confidence: 'high',
          counterevidence: 'checked',
          severityChangeConditions: 'none',
          proposedFix: 'app.use(requireAuth);',
        },
      ])
    );

    await expect(runCli(['report', '--input', input, '--output', path.join(tmpDir, 'out.md')])).rejects.toThrow(
      'process.exit(1)'
    );
    expect(stderr.some((line) => line.includes('SEC-009') && line.includes('fixVerification'))).toBe(true);

    stderr.length = 0;
    await expect(runCli(['tasks', '--input', input])).rejects.toThrow('process.exit(1)');
    expect(stderr.some((line) => line.includes('SEC-009') && line.includes('fixVerification'))).toBe(true);

    stderr.length = 0;
    await expect(runCli(['sdd', 'propose', '--input', input, '--target', tmpDir])).rejects.toThrow('process.exit(1)');
    expect(stderr.some((line) => line.includes('SEC-009') && line.includes('fixVerification'))).toBe(true);
  });

  it('report renders a legacy proposed fix, warns about fixVerification once, and exits 0', async () => {
    const input = path.join(tmpDir, 'findings.json');
    const output = path.join(tmpDir, 'out.md');
    const legacy = { title: 'legacy', severity: 'LOW', category: 'A05', description: 'd', proposedFix: 'x = 1;' };
    fs.writeFileSync(input, JSON.stringify([{ id: 'SEC-001', ...legacy }, { id: 'SEC-002', ...legacy }]));

    await runCli(['report', '--input', input, '--output', output]);

    expect(stderr.filter((line) => line.includes('fixVerification'))).toHaveLength(1);
    expect(fs.readFileSync(output, 'utf8')).toContain('#### Fix Verification\nnot recorded');
  });
});
