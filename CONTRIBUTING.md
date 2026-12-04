# Contributing to Security Review

Thank you for your interest in contributing!

## Repository Structure

```
extension.yml          ← Extension manifest
commands/              ← Spec Kit command definitions (single source of truth)
config-template.yml    ← Team brief template (not auto-read by the extension)
docs/                  ← Design, installation, and usage documentation
examples/              ← Example output reports
assets/                ← Visual assets for documentation
scripts/               ← Shell/PowerShell scripts for file detection and maintenance
```

## Development Workflow

### Command Changes

If you want to modify security review rules or detection logic:

1. Update the relevant file in `commands/`. Each command file is self-contained with its full rules, steps, and output format.
2. Run `./scripts/test-install.sh` to verify consistency.
3. If you add a new command, register it in `extension.yml` under `provides.commands`.

### Testing

Run the smoke tests:

```bash
./scripts/test-install.sh
```

### Changing the CVSS scorer

`core/cvss.ts` and `core/cvss-lookup.ts` port FIRST's CVSS v4.0 calculator at the commit pinned in `test/fixtures/cvss4/reference-pin.json`. The default tests compare the port with fixtures generated from that reference and fail when either file changes without a new proof. To change them:

1. Download FIRST's calculator at the pinned commit into a directory outside the repository (`cvss_score.js`, `cvss_lookup.js`, `max_composed.js`, `max_severity.js`, `metrics.js`, `LICENSE`). The generator checks each file's git blob id and SHA-256 before running it.
2. Regenerate the fixtures: `npx tsx test/fixtures/cvss4/generate.ts <dir> fixtures`.
3. Run the proof over every effective metric combination (slow; uses worker threads): `npx tsx test/fixtures/cvss4/generate.ts <dir> proof`. It writes `proof.json` only when the port and the reference agree everywhere.
4. Run `npm run cvss:recheck` and `npm test` before committing. The recheck needs no reference code.

## Guidelines

- **Self-Contained Commands**: Every command file must carry its full rules, steps, and output format inline. Do not reference external files except for scripts via `{SCRIPT}`.
- **Evidence-Based Reporting**: Every finding must include location (file:line) and evidence from the codebase.
- **OWASP Alignment**: Categorize all findings according to the current OWASP Top 10.
- **Actionable Remediation**: Provide concrete, code-level remediation guidance for every finding.

## Pull Requests

1. Fork the repository.
2. Create your feature branch.
3. Commit your changes.
4. Run `./scripts/test-install.sh` to verify.
5. Submit a PR with a clear description of what changed and why.

### Building and Packing

The CLI entry `bin/security-review.js` is committed and only calls `runCli` from the compiled `dist/cli/index.js`. `dist/` is not committed.

```bash
npm run build   # compile cli/ and core/ to dist/
npm pack        # the prepack script runs the build first
```

`test/packed-cli.test.ts` packs the repository and runs the packed command, so a tarball that cannot run fails `npm test`.

## Release Process

See the Release Checklist in the README for version bump procedures.
