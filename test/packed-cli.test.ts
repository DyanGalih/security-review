import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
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
});
