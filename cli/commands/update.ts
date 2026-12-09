import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const REGISTRY = 'https://registry.npmjs.org';
const PACKAGE_NAME = 'security-review';
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export interface UpdateOptions {
  yes?: boolean;
}

interface PackageMetadata {
  name?: unknown;
  version?: unknown;
}

function packageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.join(here, '..', '..', '..'), path.join(here, '..', '..')];
  const root = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'package.json')));
  if (!root) throw new Error('Cannot locate the package metadata (package.json).');
  return root;
}

async function readMetadata(): Promise<{ root: string; name: string }> {
  const root = packageRoot();
  let metadata: PackageMetadata;
  try {
    metadata = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as PackageMetadata;
  } catch (error) {
    throw new Error(`Cannot read authoritative package metadata: ${error instanceof Error ? error.message : String(error)}`);
  }
  const name = metadata.name as string;
  if (name !== PACKAGE_NAME) {
    throw new Error(`Refusing update: package metadata name is not "${PACKAGE_NAME}".`);
  }
  if (typeof metadata.version !== 'string' || !SEMVER.test(metadata.version)) {
    throw new Error(`Refusing update: package metadata version is not an exact semver.`);
  }
  return { root, name };
}

async function verifyNpmGlobalProvenance(root: string, name: string): Promise<void> {
  let npmRoot: string;
  try {
    const result = await execFileAsync('npm', ['root', '--global'], { shell: false, windowsHide: true });
    npmRoot = result.stdout.trim();
  } catch (error) {
    throw new Error(`Cannot verify npm-global installation provenance: ${diagnostic(error)}`);
  }
  if (!npmRoot) throw new Error('Cannot verify npm-global installation provenance: npm returned no global root.');

  let resolvedRoot: string;
  let resolvedGlobalRoot: string;
  try {
    resolvedRoot = await realpath(root);
    resolvedGlobalRoot = await realpath(path.join(npmRoot, name));
  } catch {
    throw new Error('Refusing update: the running package is not an installed npm-global package.');
  }
  if (resolvedRoot !== resolvedGlobalRoot) {
    throw new Error('Refusing update: only npm-global installations can self-update.');
  }
}

async function resolveRegistryVersion(name: string): Promise<string> {
  let output: string;
  try {
    const result = await execFileAsync(
      'npm',
      ['view', `${name}@latest`, 'version', '--json=false', `--registry=${REGISTRY}`],
      { shell: false, windowsHide: true },
    );
    output = result.stdout.trim();
  } catch (error) {
    throw new Error(`Cannot resolve the latest published version from the official npm registry: ${diagnostic(error)}`);
  }
  if (!output || !SEMVER.test(output)) {
    throw new Error('Refusing update: the official npm registry returned an empty or invalid exact semver.');
  }
  return output;
}

async function confirmUpdate(name: string, version: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const { confirm } = await import('@inquirer/prompts');
  return confirm({ message: `Update ${name} to ${version}?`, default: false });
}

function diagnostic(error: unknown): string {
  const value = error as { stderr?: string; message?: string };
  return (value.stderr || value.message || String(error)).trim();
}

async function rejectDryRun(): Promise<void> {
  const value = Object.entries(process.env).find(([key]) => key.toLowerCase() === 'npm_config_dry_run')?.[1];
  const enabled = value?.trim().toLowerCase();
  if (enabled === 'true' || enabled === '1') {
    throw new Error('Refusing update: npm dry-run is enabled; disable it in npm configuration or unset npm_config_dry_run before retrying.');
  }

  let result: { stdout: string };
  try {
    result = await execFileAsync(
      'npm',
      ['config', 'get', 'dry-run', '--global', '--json=false'],
      { shell: false, windowsHide: true },
    );
  } catch (error) {
    throw new Error(`Cannot verify npm dry-run configuration: ${diagnostic(error)}`);
  }
  const configured = result.stdout.trim().toLowerCase();
  if (configured === 'true' || configured === '1') {
    throw new Error('Refusing update: npm dry-run is enabled; disable it in npm configuration or unset npm_config_dry_run before retrying.');
  }
}

export async function executeUpdateCommand(options: UpdateOptions = {}): Promise<void> {
  try {
    const metadata = await readMetadata();
    await rejectDryRun();
    await verifyNpmGlobalProvenance(metadata.root, metadata.name);
    const targetVersion = await resolveRegistryVersion(metadata.name);
    const approved = options.yes || (await confirmUpdate(metadata.name, targetVersion));
    if (!approved) {
      console.error('[update error]: Update declined; rerun with --yes to confirm non-interactively.');
      process.exitCode = 1;
      return;
    }

    const target = `${metadata.name}@${targetVersion}`;
    await execFileAsync(
      'npm',
      ['install', '--global', target, `--registry=${REGISTRY}`],
      { shell: false, windowsHide: true },
    );
    console.log(`Updated ${metadata.name} to ${targetVersion}.`);
  } catch (error) {
    console.error(`[update error]: ${diagnostic(error)}. No update was completed.`);
    process.exitCode = 1;
  }
}
