import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'node:path';

const { execFileMock, realpathMock, readFileMock, confirmMock } = vi.hoisted(() => {
  return { execFileMock: vi.fn(), realpathMock: vi.fn(), readFileMock: vi.fn(), confirmMock: vi.fn() };
});

vi.mock('node:child_process', () => ({ execFile: execFileMock }));
vi.mock('node:util', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:util')>();
  return { ...actual, promisify: (fn: unknown) => fn };
});
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readFile: readFileMock, realpath: realpathMock };
});
vi.mock('@inquirer/prompts', () => ({ confirm: confirmMock }));

import { runCli } from '../cli/index.js';
import { executeUpdateCommand } from '../cli/commands/update.js';

const packageRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function queueNpm(...results: Array<{ stdout?: string; stderr?: string } | Error>) {
  execFileMock.mockImplementation(() => {
      const result = results.shift();
      return result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve({ stdout: result?.stdout ?? '', stderr: result?.stderr ?? '' });
    });
}

function enableInteractiveInput(): void {
  Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
}

describe('CLI update command', () => {
  let stderr: string[];
  let stdout: string[];

  beforeEach(() => {
    stderr = [];
    stdout = [];
    process.exitCode = undefined;
    execFileMock.mockReset();
    realpathMock.mockReset();
    readFileMock.mockReset();
    confirmMock.mockReset();
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      stderr.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(' '));
    });
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });
    realpathMock.mockResolvedValue(packageRoot);
    readFileMock.mockResolvedValue(JSON.stringify({ name: 'security-review', version: '2.2.0' }));
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it('dispatches update explicitly and rejects unsupported extra arguments', async () => {
    queueNpm({ stdout: 'false\n' }, { stdout: `${packageRoot}\n` }, { stdout: '2.3.0\n' }, {});
    await runCli(['update', '--yes']);

    expect(execFileMock).toHaveBeenNthCalledWith(
      1,
      'npm',
      ['config', 'get', 'dry-run', '--global', '--json=false'],
      { shell: false, windowsHide: true },
    );
    expect(execFileMock).toHaveBeenNthCalledWith(
      2,
      'npm',
      ['root', '--global'],
      { shell: false, windowsHide: true },
    );
    expect(stdout).toEqual(['Updated security-review to 2.3.0.']);

    process.exitCode = undefined;
    stderr.length = 0;
    execFileMock.mockClear();
    await runCli(['update', '--yes', '--unexpected']);

    expect(execFileMock).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(stderr).toEqual(['[update error]: Only --yes/-y is supported for update']);
  });

  it('declines interactively without installing', async () => {
    enableInteractiveInput();
    confirmMock.mockResolvedValue(false);
    queueNpm({ stdout: 'false\n' }, { stdout: `${packageRoot}\n` }, { stdout: '2.3.0\n' });

    await executeUpdateCommand();

    expect(confirmMock).toHaveBeenCalledWith({
      message: 'Update security-review to 2.3.0?',
      default: false,
    });
    expect(execFileMock).toHaveBeenCalledTimes(3);
    expect(execFileMock.mock.calls[2]).toEqual([
      'npm',
      ['view', 'security-review@latest', 'version', '--json=false', '--registry=https://registry.npmjs.org'],
      { shell: false, windowsHide: true },
    ]);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(['[update error]: Update declined; rerun with --yes to confirm non-interactively.']);
    expect(process.exitCode).toBe(1);
  });

  it('uses --yes without confirmation and installs the registry-resolved version', async () => {
    queueNpm({ stdout: 'false\n' }, { stdout: `${packageRoot}\n` }, { stdout: '2.3.0\n' }, {});

    await executeUpdateCommand({ yes: true });

    expect(confirmMock).not.toHaveBeenCalled();
    expect(execFileMock).toHaveBeenNthCalledWith(
      3,
      'npm',
      ['view', 'security-review@latest', 'version', '--json=false', '--registry=https://registry.npmjs.org'],
      { shell: false, windowsHide: true },
    );
    expect(execFileMock).toHaveBeenNthCalledWith(
      4,
      'npm',
      ['install', '--global', 'security-review@2.3.0', '--registry=https://registry.npmjs.org'],
      { shell: false, windowsHide: true },
    );
    expect(stdout).toEqual(['Updated security-review to 2.3.0.']);
    expect(stderr).toEqual([]);
  });

  it('fails closed when npm dry-run is enabled', async () => {
    const previous = process.env.npm_config_dry_run;
    process.env.npm_config_dry_run = 'true';

    try {
      await executeUpdateCommand({ yes: true });
    } finally {
      if (previous === undefined) delete process.env.npm_config_dry_run;
      else process.env.npm_config_dry_run = previous;
    }

    expect(execFileMock).not.toHaveBeenCalled();
    expect(stdout).toEqual([]);
    expect(stderr[0]).toContain('npm dry-run is enabled');
    expect(process.exitCode).toBe(1);
  });

  it('fails closed when npm dry-run is enabled in effective npm configuration', async () => {
    const previous = process.env.npm_config_dry_run;
    delete process.env.npm_config_dry_run;
    queueNpm({ stdout: 'true\n' });

    try {
      await executeUpdateCommand({ yes: true });
    } finally {
      if (previous === undefined) delete process.env.npm_config_dry_run;
      else process.env.npm_config_dry_run = previous;
    }

    expect(execFileMock).toHaveBeenCalledWith(
      'npm',
      ['config', 'get', 'dry-run', '--global', '--json=false'],
      { shell: false, windowsHide: true },
    );
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(stdout).toEqual([]);
    expect(stderr[0]).toContain('disable it in npm configuration');
    expect(process.exitCode).toBe(1);
  });

  it('fails closed for an unsupported npm-global provenance', async () => {
    realpathMock.mockResolvedValueOnce(packageRoot).mockResolvedValueOnce('/other/security-review');
    queueNpm({ stdout: 'false\n' }, { stdout: `${packageRoot}\n` });

    await executeUpdateCommand({ yes: true });

    expect(execFileMock).toHaveBeenCalledTimes(2);
    expect(stdout).toEqual([]);
    expect(stderr[0]).toContain('only npm-global installations can self-update');
    expect(process.exitCode).toBe(1);
  });

  it.each([
    ['mismatched package name', { name: 'another-package', version: '2.2.0' }, 'name is not "security-review"'],
    ['missing package version', { name: 'security-review' }, 'version is not an exact semver'],
    ['malformed package version', { name: 'security-review', version: 'not-semver' }, 'version is not an exact semver'],
  ])('%s fails closed before provenance, registry, or install checks', async (_caseName, metadata, expectedError) => {
    readFileMock.mockResolvedValue(JSON.stringify(metadata));

    await executeUpdateCommand({ yes: true });

    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(realpathMock).not.toHaveBeenCalled();
    expect(execFileMock).not.toHaveBeenCalled();
    expect(confirmMock).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join(' ')).toContain(expectedError);
  });

  it.each([
    ['malformed registry version', { stdout: 'not-semver\n' }, 'invalid exact semver'],
    ['registry npm failure', new Error('registry unavailable'), 'registry unavailable'],
    ['install npm failure', { stdout: '2.3.0\n' }, 'install failed'],
  ])('%s fails nonzero without a success message', async (name, registryOrInstall, expectedError) => {
    if (name === 'install npm failure') {
      queueNpm(
        { stdout: 'false\n' },
        { stdout: `${packageRoot}\n` },
        registryOrInstall as { stdout: string },
        new Error('install failed'),
      );
    } else {
      queueNpm(
        { stdout: 'false\n' },
        { stdout: `${packageRoot}\n` },
        registryOrInstall as { stdout?: string } | Error,
      );
    }

    await executeUpdateCommand({ yes: true });

    expect(process.exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join(' ')).toContain(expectedError);
  });
});
