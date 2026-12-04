import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ponytail: needs `tar` and a POSIX shebang; the project declares no Windows support target.
describe('packed CLI', () => {
  let tmp = '';
  let packedFiles: string[] = [];
  let binPath = '';
  let version = '';

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'sr-packed-cli-'));
    const pkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8')) as { version: string };
    version = pkg.version;

    // Remove the build output so only `prepack` can put dist/ in the tarball.
    await rm(path.join(repoRoot, 'dist'), { recursive: true, force: true });

    await run('npm', ['pack', '--pack-destination', tmp], { cwd: repoRoot });
    const tarball = (await readdir(tmp)).find((name) => name.endsWith('.tgz'));
    if (!tarball) throw new Error('npm pack produced no tarball');
    // Read the file list from the tarball itself: the shape of `npm pack --json` differs across npm versions.
    const listing = await run('tar', ['-tzf', path.join(tmp, tarball)]);
    packedFiles = listing.stdout.split('\n').map((entry) => entry.replace(/^package\//, ''));

    await run('tar', ['-xzf', path.join(tmp, tarball), '-C', tmp]);
    // Reuse the installed dependencies so the test needs no network.
    await symlink(path.join(repoRoot, 'node_modules'), path.join(tmp, 'package', 'node_modules'), 'dir');
    binPath = path.join(tmp, 'package', 'bin', 'security-review.js');
  }, 120_000);

  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it('packs the bin entry and the built CLI', () => {
    expect(packedFiles).toContain('bin/security-review.js');
    expect(packedFiles).toContain('dist/cli/index.js');
  });

  it('runs --version when executed directly', async () => {
    const { stdout } = await run(binPath, ['--version']);
    expect(stdout.trim()).toBe(version);
  });

  it('exits 1 with a message for an unknown command', async () => {
    const failure = await run(binPath, ['no-such-command']).then(
      () => null,
      (error: { code?: number; stderr?: string }) => error,
    );
    expect(failure?.code).toBe(1);
    expect(failure?.stderr).toContain('Unknown command');
  });

  it('--fail-on exits 2 in a real process and flushes a large report to stdout', async () => {
    // Enough findings that the rendered report is larger than one 64 KiB pipe buffer.
    const findings = Array.from({ length: 300 }, (_, i) => ({
      id: `SEC-${String(i + 1).padStart(3, '0')}`,
      title: `Finding ${i + 1}`,
      severity: i === 0 ? 'HIGH' : 'LOW',
      category: 'A01',
      description: 'x'.repeat(200),
      confidence: 'high',
      counterevidence: 'checked',
      severityChangeConditions: 'none',
    }));
    const input = path.join(tmp, 'gate-findings.json');
    await writeFile(input, JSON.stringify({ findings, coverage_complete: true }));

    const failure = await run(binPath, ['report', '--input', input, '--output', '-', '--fail-on', 'high'], {
      maxBuffer: 16 * 1024 * 1024,
    }).then(
      () => null,
      (error: { code?: number; stdout?: string; stderr?: string }) => error,
    );
    expect(failure?.code).toBe(2);
    expect(failure?.stdout?.length ?? 0).toBeGreaterThan(64 * 1024);
    expect(failure?.stdout).toContain('SEC-300');
    // The report's last line is the completeness statement, so its presence at the end shows nothing was cut off.
    expect(failure?.stdout?.trimEnd().endsWith('**Completeness:** complete')).toBe(true);
    expect(failure?.stdout).not.toContain('[report gate]');
    expect(failure?.stderr).toContain('[report gate]: FAILED --fail-on high');
  });

  it('ships FIRST\'s licence notice with the ported CVSS scorer', async () => {
    const license = await readFile(path.join(repoRoot, 'test/fixtures/cvss4/LICENSE'));
    // The committed copy must be FIRST's LICENSE at the pinned commit, byte for byte.
    const blob = createHash('sha1').update(`blob ${license.length}\0`).update(license).digest('hex');
    expect(blob).toBe('2414303531f03f8f1ecb6e3217e7303ee376f0b0');
    const pin = JSON.parse(await readFile(path.join(repoRoot, 'test/fixtures/cvss4/reference-pin.json'), 'utf8')) as {
      files: { LICENSE: { sha256: string } };
    };
    expect(createHash('sha256').update(license).digest('hex')).toBe(pin.files.LICENSE.sha256);

    const notice = license.toString('utf8').trimEnd();
    const ported = 'Ported from https://github.com/FIRSTdotorg/cvss-v4-calculator at c5b0d409ae9f57c44264c6ce5f27d89298e1d32a';
    for (const rel of ['dist/core/cvss.js', 'dist/core/cvss-lookup.js', 'docs/third-party-notices.md']) {
      expect(packedFiles, rel).toContain(rel);
      const text = await readFile(path.join(tmp, 'package', rel), 'utf8');
      expect(text.includes(notice), `${rel} carries the full notice`).toBe(true);
      if (rel.startsWith('dist/')) expect(text.includes(ported), `${rel} names the port's source`).toBe(true);
    }
    expect(await readFile(path.join(tmp, 'package', 'docs/third-party-notices.md'), 'utf8')).toContain('c5b0d409ae9f57c44264c6ce5f27d89298e1d32a');
  });

  it('scores a CVSS 4.0 vector from the packed install', async () => {
    const { stdout } = await run(binPath, ['cvss', 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', '--json']);
    expect(JSON.parse(stdout)).toMatchObject({ score: 9.3, rating: 'Critical', macroVector: '000200' });
  });
});
