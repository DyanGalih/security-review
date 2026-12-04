import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runCli } from '../cli/index.js';
import { executeCvssCommand } from '../cli/commands/cvss.js';
import { CvssInternalError } from '../core/cvss.js';

const BASE = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N';

describe('cvss command', () => {
  let stdout: string[];
  let stderr: string[];

  beforeEach(() => {
    stdout = [];
    stderr = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      stderr.push(args.map(String).join(' '));
    });
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prints the score, rating, and nomenclature', async () => {
    await runCli(['cvss', BASE]);
    const out = stdout.join('\n');
    expect(out).toContain('9.3');
    expect(out).toContain('Critical');
    expect(out).toContain('CVSS-B');
    expect(stderr).toEqual([]);
  });

  it('prints one decimal for a whole score', async () => {
    await runCli(['cvss', 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H']);
    expect(stdout.join('\n')).toContain('10.0');
  });

  it('prints one JSON object with --json', async () => {
    await runCli(['cvss', BASE, '--json']);
    expect(stdout).toHaveLength(1);
    const result = JSON.parse(stdout[0]);
    expect(result).toEqual({ vector: BASE, score: 9.3, rating: 'Critical', nomenclature: 'CVSS-B', macroVector: '000200' });
  });

  const rejected: string[][] = [['cvss', 'CVSS:3.1/AV:N'], ['cvss', '--json'], ['cvss'], ['cvss', BASE, BASE]];
  for (const args of rejected) {
    it(`rejects ${JSON.stringify(args)} on stderr with exit 1 and empty stdout`, async () => {
      await expect(runCli(args)).rejects.toThrow('process.exit(1)');
      expect(stdout).toEqual([]);
      expect(stderr.join('\n')).toContain('[cvss error]');
    });
  }

  it('does not repeat an unknown option', async () => {
    await expect(runCli(['cvss', BASE, '--x\x1b[31mXX'])).rejects.toThrow('process.exit(1)');
    const err = stderr.join('\n');
    expect(err).toContain('unknown option');
    expect(err).not.toContain('\x1b');
    expect(err).not.toContain('XX');
  });

  it('reports an internal scoring error as a failure, not an absent score', () => {
    const throwing = () => {
      throw new CvssInternalError('no qualifying maximal vector');
    };
    expect(() => executeCvssCommand([BASE], throwing)).toThrow('process.exit(1)');
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(['[cvss error]: internal scoring error']);
  });

  it('reports any other error with fixed text only', () => {
    const throwing = () => {
      throw new Error('\x1b[31mXX');
    };
    expect(() => executeCvssCommand([BASE], throwing)).toThrow('process.exit(1)');
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(['[cvss error]: internal scoring error']);
  });

  it('keeps the global help and version flags', async () => {
    await runCli(['cvss', '--help']);
    expect(stdout.join('\n')).toContain('cvss <vector> [--json]');
    stdout.length = 0;
    await runCli(['cvss', '--version']);
    expect(stdout.join('\n')).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
