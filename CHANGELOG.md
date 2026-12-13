# Changelog

## v2.2.1

- **Global installation onboarding docs** (PR #25, PR #26):
  - Updated `README.md`, `docs/installation.md`, and `landing/index.html` to present `npm install -g security-review` followed by `security-review init` as the primary setup flow.
  - Clarified that `npx` runs from npm's temporary cache (non-global) and does not enable `security-review update`.

## v2.2.0

- **CLI global self-update command** (change `add-cli-self-update`):
  - Adds `security-review update [-y|--yes]` to update a supported npm-global installation to this package's exact version, honoring effective npm dry-run configuration.

- **Native agent skill registration** (PR #22):
  - Installs native skills for OpenCode under `.opencode/skills/`, Codex and Antigravity under `.agents/skills/`, and preserves OpenCode slash commands under `.opencode/commands/`.
  - Detects legacy Codex and Antigravity skill directories, keeps duplicate skill metadata unique, and safely refreshes generated `AGENTS.md` paths.
  - Re-run `security-review init` to refresh prompts in the selected current agent directories. Legacy `.codex/skills/` and `.agent/skills/` copies remain unchanged and must be migrated or removed separately if still used.

- **Package-runner check: clearer omission wording** (change `runner-check-wording`): the locked-name rule's sentence on filtered installs and names declared outside the installed directory or workspace now names what is left out, any declared name, instead of saying "it". Wording only; no name that counted as fetched before now counts as locked. Re-run `security-review init` to refresh installed prompts.
- **Package-runner check: installs that resolve a name again** (change `install-re-resolution`): a declared name is no longer judged the locked copy when its locked version does not satisfy its manifest range and not every install before the run is frozen by its command or flag (`npm ci`, `--frozen-lockfile`, Yarn's `--immutable`, `bun ci`, `install.frozenLockfile = true`; a CI default does not count), or when an update or add command (`npm update`, `npm install <name>`, `pnpm update`, `pnpm add`, `yarn upgrade`, `yarn up`, `yarn add`, `bun update`, `bun add`) resolves it anywhere before the run. A Yarn 1 frozen install in a workspace is `needs_follow_up`. The Bun rules now treat `BUN_CONFIG_SKIP_LOAD_LOCKFILE` set to exactly `0` as loading the lockfile, and a root override to a committed `file:` or `link:` path, or to a `workspace:` spec a committed workspace member satisfies, no longer unlocks the name. Prompt text only. Re-run `security-review init` to refresh installed prompts.
- **Bun lockfile settings in the package-runner check** (change `bun-install-lockfile-settings`): a name a Bun install puts on disk is no longer judged the locked copy when the install sets `BUN_CONFIG_SKIP_LOAD_LOCKFILE`, or when it is not frozen (`bun ci`, `--frozen-lockfile`, `install.frozenLockfile = true`) and a root `overrides` (or, without it, `resolutions`) entry gives the name anything other than a version or range its `bun.lock` entry satisfies. Prompt text only. Re-run `security-review init` to refresh installed prompts.
- **Package-runner check precision** (change `runner-check-precision`):
  - An `npx`, `npm exec`, or `npm x` run with `--package` options is local when every `--package` spec is a declared, locked, and installed package that the locked-name or explicit-version rules settle as local. One spec that is not local, a `--package` tag, and a `--package` option of any other runner stay fetched, unless the `--no` rule applies. `npx -p` is read as `--package`.
  - When the files show `BUN_CREATE_DIR` set for a `bun create` run to a directory they cannot settle, a `bunx create-<template>` judgement says in its evidence that an unknown template there could take its place, and a `not_applicable` outcome becomes `needs_follow_up`.
  - A local `bun create` template's dependency counts as locked only when a lockfile the install actually reads records it at a version that satisfies the template's range: outside a workspace, a copied `bun.lock`; inside one, the committed root `bun.lock`, present where the install runs, recording it under its own name. A `bun.lockb`, a copied lockfile inside a workspace, and any lockfile when the files cannot place the destination do not count. Before, any copied Bun lockfile locked every template dependency.
  - No lockfile locks a template dependency when `BUN_CONFIG_SKIP_LOAD_LOCKFILE` is set for the install, and a lockfile entry does not lock a name that a root `overrides` (or, without it, `resolutions`) entry gives anything other than a version or range the entry satisfies, because Bun may then resolve it again.
  - Prompt text only: no findings-schema or CLI change. Re-run `security-review init` to refresh installed prompts.
- **Package-runner check refinements** (change `runner-check-refinements`):
  - A local `bun create` template's `not_applicable` now covers only where the template comes from. Unless the run passes `--no-install`, the dependencies the template's own `package.json` lists are judged as that install resolves them: Bun copies a template's `bun.lock` or `bun.lockb` but not its other lockfiles, so they are otherwise unlocked.
  - A `bun create` template is also local when `BUN_CREATE_DIR` is set for the run, like any other environment setting, to a directory committed in the repository and the template is committed there. A `.env` file counts when an explicit loader such as `bun --env-file`, a compose `env_file`, or a dotenv wrapper loads it; a value only `bun run`'s automatic loading would supply counts as an unsettled directory, because that loading depends on the Bun version and settings. When the files show `BUN_CREATE_DIR` set to a directory they cannot settle, a template `.bun-create` would supply is `needs_follow_up`.
  - An exact version or range for `npx`, `npm exec`, `npm x`, and the mapped `npm init` and `npm create` name runs the locked copy when the declared package's own locked version matches, under the locked-name rules. Tags, mismatches, unlocked names, and `bunx` versions stay fetched.
  - Prompt text only: no findings-schema or CLI change. Re-run `security-review init` to refresh installed prompts.
- **Package-runner check covers create forms** (change `runner-check-followups`):
  - The once-per-audit package-runner check also finds `npm init <initializer>`, `npm create`, `pnpm create`, `yarn create`, and `bun create`. Each initializer maps to the package it runs as npm and pnpm map it (`foo` to `create-foo`, `@scope` to `@scope/create`, `@scope/foo` to `@scope/create-foo`, versions kept; pnpm and Yarn 2 or later keep a name already starting with `create-`, and Yarn 2 or later keeps `create` and `@scope/create` as they are). `npm init` and `npm create` are judged as `npm exec` of that package, except that only that package itself, declared and locked, counts as a local copy (not another package's binary of the same name), and `pnpm create` and `yarn create` as fetched runs of it; in Yarn 2 or later the last `-p` or `--package` option before the initializer names the package `yarn create` fetches instead. An `npm init` or `npm create` with no initializer fetches nothing and is not recorded. Each invocation gets one coverage entry.
  - `bun create` is judged by where its template comes from. A `.bun-create/<template>` directory committed where the command runs, an absolute path inside the repository, `react`, and `next` are `not_applicable`. `elysia`, `elysia-buchta`, and `stric` are fetched from `@bun-examples` on the public npm registry, whatever the repository's registry configuration. A GitHub form, a scoped name, or a path outside the repository is `needs_follow_up`. Any other name is judged as `bunx create-<template>`.
  - The devDependency omission rule now depends on the package manager. For an install run by Yarn 2 or later, `NODE_ENV=production` alone no longer counts as leaving devDependencies out, and neither do `.npmrc` settings or `npm_config_*` variables, which Yarn 2 or later does not read. Bun's own signals now count: `bun install --production`, `--omit dev`, and `install.production` in a committed `bunfig.toml`. Every other omission signal still counts.
  - Prompt text only: no findings-schema or CLI change. Re-run `security-review init` to refresh installed prompts.
- **CVSS 4.0 scores computed from findings' vectors** (change `cvss-findings`):
  - Findings gain an optional `cvssVector`. `cvssVersion` is now required with `cvssScore` or `cvssVector`, and a vector must start with `CVSS:<cvssVersion>/`.
  - For a 4.0 finding with a vector, the findings loader scores the vector and sets `cvssScore` to the computed score with one decimal. Loading fails when the vector is invalid (the error never repeats it), when a supplied `cvssScore` differs from the computed one (compared as numbers, so `10` matches `10.0`), or when the computed rating is above the finding's severity; a rating below the severity is a warning. CVSS 3.1 values are kept as supplied.
  - A 4.0 vector stored in `cvssScore` with no `cvssVector` is read as the vector and scored, with one warning giving the number of findings migrated. A malformed value there is not a vector: it is left as it is, with no error or warning. A plain 4.0 score without a vector is unchanged.
  - The report shows a scored 4.0 finding as `**CVSS 4.0 Score:** 9.3 (Critical, CVSS-B)` and adds a `**CVSS Vector:**` line for any finding with a vector.
  - `sr-audit`, `sr-staged`, and `sr-branch` tell the agent to write the vector and copy the score printed by `security-review cvss`, never computing a 4.0 score itself; `sr-export` takes the score from the report. Re-run `security-review init` to refresh installed prompts.
- **Family sweeps in full audits** (change `discovery-sweeps`):
  - `sr-audit` gains a Family Sweep section: after each filed finding, the agent checks the rest of its family (other callers of the same sink or helper, the same entry through other routes, methods, versions, aliases, and batch or admin paths, and the same kind of sink elsewhere) and maps which component writes and which reads each shared field that crosses a trust boundary.
  - Each family is swept at most once per audit, and findings a sweep files never start another sweep; families left unswept are listed as coverage caveats. Sweeps stay inside the audit's resolved scope: a file, directory, or diff audit sweeps only that scope and says so in its coverage caveats.
  - Once per audit, package-runner invocations (`npx`, `npm exec`, `npm x`, `pnpm dlx`, `pnx`, `pnpx`, `yarn dlx`, `bunx`, `bun x`) in scripts, CI, and docs are judged from repository files only (`npm exec` and `npm x` as `npx`, except in how they parse options; `bun x` exactly as `bunx`): manifests, lockfiles, and committed registry configuration. A `dlx` run, a version tag, or `--package` is fetched from a registry whatever the lockfile says, so it is judged by the registry its name is routed to; an internal-looking name routed to the public registry is an A03 dependency-confusion candidate, a tool fetched unpinned under its officially documented name is only a hardening note, and any other fetched name, or one those files cannot settle, is `needs_follow_up` coverage noting that public ownership was not checked. A locked name counts as installed only after an install step in the same job that includes it: an install that omits devDependencies (`--omit=dev`, `--production`, `NODE_ENV=production`, or a committed `.npmrc`, unless an npm `--include=dev` overrides it) or runs in another directory or workspace does not count, nor does a Plug'n'Play install (Yarn 2+ by default, or pnpm `node-linker=pnp`), which leaves no `node_modules`; a package removed after the install (a prune that drops it, a deleted `node_modules`, or an image stage without it) no longer counts; and a restored cache with no install, or an install the files cannot settle, is `needs_follow_up`. A binary name a declared package provides, as its lockfile records (`package-lock.json` v2+ `bin`) or a workspace package's manifest declares, counts like the declared name under the same install conditions; one the lockfile cannot settle (pnpm `hasBin`, package-lock v1, Yarn 1, `bun.lockb`) is `needs_follow_up`. A declared npm alias (`npm:` spec) does not lock its alias name: a run of that name is judged as fetched. Under `bunx`, a declared package name counts as locked only when the package provides a binary of its unscoped name. An `npx`, `npm exec`, or `npm x` run whose own options include `--no` (for `npx`, also `--no-install`; for `npm exec` and `npm x`, which do not accept it, `--no` only) and no later `--yes` or `-y` never fetches, even with a version tag or `--package`, so it is not a dependency-confusion candidate; `npx` reads its options only before the package name, while `npm exec` and `npm x` read them anywhere before a `--` separator; a `--no` given to `bunx` or `bun x` does not stop a fetch. Each invocation gets one coverage entry, whose surface names the command and its position when one line holds more than one. The agent never runs a package manager or the named package, never queries a registry or looks a name up anywhere off the machine (no web search or documentation fetch), and redacts registry credentials.
  - Every sibling a sweep finds is recorded in the coverage ledger, naming the finding it started from; one found but not examined is `needs_follow_up` and keeps coverage incomplete.
  - Prompt text only: no findings-schema or CLI change. Re-run `security-review init` to refresh installed prompts.
- **CVSS 4.0 calculator** (change `cvss-calculator`):
  - New command `security-review cvss <vector> [--json]` prints the CVSS 4.0 score, rating, and nomenclature of a vector, or exits `1` with the reason when the vector is invalid.
  - The scorer (`core/cvss.ts`, `core/cvss-lookup.ts`) is a port of FIRST's reference calculator at commit `c5b0d409ae9f57c44264c6ce5f27d89298e1d32a` (BSD-2-Clause; notice in `docs/third-party-notices.md`). It matches the reference on every Base-only vector, a stratified set, and, in a hand-run proof, every effective metric combination.
  - Vector syntax is strict: specification order, all Base metrics, no repeats. FIRST's calculator page is laxer.

- **Opt-in severity gate for CI** (change `ci-gate`):
  - `report --fail-on <critical|high|medium|low|informational>` writes the report, then exits `2` when a finding is at or above the threshold. Every finding counts, whatever its `verificationStatus`.
  - `--fail-on=<severity>` is accepted. `--fail-on` requires `--input <file>`; an option in the file's place counts as missing. An unknown or missing value, a missing `--input`, or a repeated `--fail-on` exits `1` before anything is written; there is no default threshold. In a gated run, `-h`, `-v`, `--help`, and `--version` are never treated as global flags, and `--fail-on` on any command other than `report` exits `1`.
  - With the flag, one stderr line states the result, the open `needs_follow_up` coverage count, and incomplete coverage.
  - New exit code `2`, returned only with `--fail-on`. Without the flag, behaviour and exit codes are unchanged. See the Exit codes section of `docs/cli-reference.md`.
- **Verified or withheld proposed fixes** (change `fix-verification`):
  - **Behaviour change (validation):** a non-legacy finding with a proposed fix and no `fixVerification` now fails validation in `report`, `tasks`, and `sdd propose`. Legacy findings still load; their fix verification renders as `not recorded` with one warning.
  - Findings JSON accepts `fixVerification`: the invariant the fix enforces and a status with a note for five ordered gates (`applicability`, `securityClosure`, `bypassReview`, `preservedBehavior`, `repositoryChecks`).
  - A finding with a `failed` gate must not carry `proposedFix`; the fix is withheld and the failed gate is shown.
  - Every gate needs a note. A gate may be `executed` only in a report whose `review_type` is `verify` (or `export`, which copies records unchanged).
  - Reports and the `sdd propose` design render a `Fix Verification` block. A whitespace-only `proposedFix` is no longer rendered as an empty patch.
  - `sr-audit`, `sr-staged`, `sr-branch`, and `sr-verify` gained a Fix Verification section; only `sr-verify` may record a gate as `executed`, and only inside its sandbox. `sr-export` copies a patch only together with its record.
  - Re-run `security-review init` to refresh installed prompts.

- **Working packed CLI** (change `bd-02-working-cli`):
  - Committed the thin entry `bin/security-review.js`; it only calls `runCli` from the compiled output.
  - Narrowed the `.gitignore` rule for `bin/` so that one file is tracked.
  - Added a `prepack` script, so `npm pack` and `npm publish` always build `dist/` first.
  - Added `test/packed-cli.test.ts`, which packs the repository and runs the packed command.

## v2.1.0

- **Agent-first onboarding and single-CLI entrypoint cleanup** (change `agent-first-entrypoint-and-landing-cleanup`):
  - Streamlined `src/README.md` Quickstart to a crisp 2-step agent onboarding workflow (`1. npx security-review init`, `2. /sr-staged`), removing the verbose list of manual standalone CLI commands.
  - Clarified that no LLM API keys are required for the CLI, as all whitebox reasoning is executed directly within the host AI coding assistant session.
  - Updated `src/landing/index.html` hero CTA to `Initialize (npx security-review init)`.
  - Redesigned the Terminal HUD preview into a 2-step visual walkthrough demonstrating `npx security-review init` skill provisioning followed by `agent> /sr-staged` execution.
  - Standardized the landing page Quickstart callout on `$ npx security-review init` with immediate `/sr-staged` next-step guidance.

- **Harden cross-SDD command contracts and standards alignment** (change `harden-cross-sdd-command-contracts`):
  - Added adapter resolution and compact mandatory preflights across all 10 command prompts for OpenSpec, Spec-Kit, and generic workflows.
  - Aligned standards mappings to stable ASVS 5.0.0 and CVSS 4.0, preserving explicitly versioned legacy ASVS and CVSS 3.1 compatibility.
  - Aligned validator schemas and `FindingsReport` review types (`verify`, `followup`) with canonical fields (`cwe_ids`, `asvs_requirements`, `mitre_techniques`).
  - Added full-audit provenance tracking (`reviewed_commit`, `reviewed_branch`, `working_tree_state`, `exclusions`, `unreadable_areas`).
  - Enforced authorization gates separating inert PoC text generation from file writes, script execution, and HTTP requests.
  - Packaged standalone adapter templates (`generic.md`, `openspec.md`, `resolve.md`, `spec-kit.md`) under `adapters/` and automated their installation in `init`.
  - In branch and staged review modes, resolved review policy from base/HEAD ref to prevent reviewed diffs from narrowing their own audit scope.
  - Made full-audit Markdown report persistence conditional on user request and updated section guidance.
  - Preserved backward compatibility for descriptive finding-level CWE identifiers in findings JSON loader.


- **Dependency vulnerability remediation** (change `fix-dependency-vulnerabilities`):
  - Upgraded `vitest` in `devDependencies` to `^4.1.12`, resolving arbitrary file read / path traversal (GHSA-82fw-gwwq-j7x9) and RCE vulnerabilities (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr).
  - Upgraded `js-yaml` in `dependencies` to `^4.3.2`, resolving high-severity empty merge source CPU denial-of-service vulnerability (GHSA-2883-xcg3-v3hh).
  - Addresses Dependabot alerts reported in [GitHub Issue #3](https://github.com/DyanGalih/security-review/issues/3) for downstream repository consumers and Spec-Kit extension installations.

- **Finding bar and verification safety** (change `finding-bar-and-verify-safety`):
  - `sr-audit`, `sr-staged`, `sr-branch`, and `sr-verify` gain a Finding Bar: a finding names the lower-trust principal, accepted input or action, intended control, crossed boundary, affected principal or resource, and observed or owner-observable result. Below-bar candidates become `needs_follow_up` or `not_applicable` coverage; checklist deviations, defense-in-depth advice, and self-impact are not findings. Coverage entries are kept per surface and risk area.
  - **Behaviour change**: `high` confidence now requires an executed reproduction; a complete source trace that was not executed is at most `medium`.
  - `sr-audit` chooses focus areas from trust boundaries found in source and asks one question when a request could mean a focused answer or a full audit.
  - **Behaviour change**: `sr-verify` runs reproductions only inside an OS-enforced sandbox (no external network, empty allow-listed environment, read-only target and toolchain, scratch-only writes, resource limits, no host paths beyond the target, toolchain, and scratch directory), names the mechanism for each control, and never copies secret values from execution output into the report. When the host cannot provide every control it no longer runs reproductions; it keeps the finding at reduced confidence, marks coverage incomplete, and writes a validation plan. `MITIGATED` keeps the finding at lowered severity, and confidence is shown as a label. Re-run `security-review init` to refresh installed prompts.
  - Merged with Playwright E2E verification: browser checks are the one network exception, limited to the explicitly confirmed authorized test origin, with every other sandbox control kept. Playwright specs are written and run in the scratch directory and offered as proposed `tests/security/` files instead of being written into the target repository. `FIX_SUGGESTION` applies only to a previously reported finding with no remaining credible exploit path.

- **Playwright End-to-End Security Finding Verification (`/sr-verify`)**:
  - Added automated browser-driven E2E verification using Playwright to test finding exploitability against running web applications.
  - Supported `--headless` (default background) and `--headed` (real-time visual browser) execution modes.
  - Added automatic environment resolution (`TEST_BASE_URL`, `APP_URL`, `.security-review/security-review.yml`, `playwright.config.ts`, `.env`) and local/global Playwright dependency detection.
  - Expanded finding classification taxonomy to include `FIX_SUGGESTION` for independently verified hygiene improvements without downgrading unverified vulnerabilities.
  - Standardized non-destructive test generation under `tests/security/<finding-id>.spec.ts` with step-by-step reproduction instructions in verification reports.
  - Extended report schema, field registry, and validator with `fix_suggestion_count` and `e2e_verified`.
  - Verify reports now count only active findings in `total_findings` and severity counts; false positives and accepted risks are tracked through `findings_evaluated` and status counts.

- **Closure discipline and coverage ledger** (change `review-closure-coverage`):
  - Findings carry `confidence` (`high` | `medium` | `low`), `confidenceRationale`, `counterevidence`, and `severityChangeConditions`; reports render them per finding. **BREAKING**: the numeric `confidence` type is replaced by the label (nothing in the CLI read the number).
  - Findings JSON gains `coverage[]`, `coverage_complete`, and `coverage_caveats`; every report gains a numbered `Coverage` section and the frontmatter field `coverage_complete`. Absent completeness renders as `false` with the caveat `completeness not recorded`.
  - One shared loader validates findings JSON for `report`, `tasks`, and `sdd propose`; errors exit 1, legacy findings (none of the new fields) render with warnings. Finding text can no longer open headings or close fences in the rendered Markdown.
  - `validate` accepts `review_type: verify` and requires `coverage_complete`. **BREAKING**: the undocumented aliases `remediation`, `plan-review`, and `tasks-review` are no longer accepted. **Migration**: existing report files need `coverage_complete: false` plus a `coverage_caveats` entry (for example `predates coverage tracking`) added to their frontmatter, or regeneration with `report`; until then `validate` rejects them and `sync-headers` leaves them out of the index.
  - Prompts `sr-audit`, `sr-staged`, `sr-branch`, and `sr-verify` gain Candidate Closure and Coverage Ledger sections; `sr-branch` and `sr-staged` gain Diff Scope (newly reached sinks, removed or narrowed controls, weakened shared helpers). Re-run `security-review init` to refresh installed prompts.
  - `docs/field-registry.md` gains a `Required` column, finding-level and coverage-entry field tables; a schema drift test keeps the registry, `field-summaries.yml`, validator, generator, types, and prompt headers in agreement. `npm run lint` now type-checks `test/` as well.

## v2.0.0

- **Major Rebrand & Standalone Decoupling**:
  - Rebranded package and binaries to standalone `security-review` (`https://github.com/DyanGalih/security-review`).
  - Decoupled standalone CLI & Agent skills (`/sr-*` and `/security-review.*`) from Spec-Kit while preserving complete backward compatibility for Spec-Kit extensions (`speckit.security-review.*`).
  - Added interactive multi-agent skill installer via `security-review init .` supporting Antigravity, Claude Code, Cursor, OpenCode, Codex, Gemini CLI, Goose CLI, and Windsurf.
  - Standardized short slash command prefixes (`/sr-audit`, `/sr-staged`, `/sr-branch`, `/sr-plan`, `/sr-tasks`, `/sr-followup`, `/sr-apply`, `/sr-export`, `/sr-init`).
  - Renamed core audit command template from `security-review.md` to `security-audit.md` (while keeping `speckit.security-review.audit` in `extension.yml`).
  - Generalized all 9 command prompts to remove framework-specific coupling while supporting generic planning documents (`plan.md`, `design.md`, `tasks.md`).
  - Added `security_task` as primary report frontmatter field with seamless fallback support for `spec_kit_task`.
  - Added Finding Re-Verification & Safe Proof-of-Concept (PoC) generation skill (`/sr-verify` / `commands/security-verify.md`), classifying findings (`CONFIRMED`, `FALSE_POSITIVE`, `MITIGATED`, `ACCEPTED_RISK`) and generating non-destructive unit test PoCs and curl reproductions.
  - Added modern promotional landing page under `src/landing/` (`index.html`, `styles.css`, `new_logo.png`).
- **CLI & Runtime Enhancements**:
  - **Centralized `.security-review/` Configuration**: Standardized all project-internal configurations and workspace caches under `<workspace>/.security-review/` (`.security-review/security-review.yml`, `.security-review/findings.json`), with automatic migration for legacy root config files during `init`.
  - **Automatic Report Persistence & Latest Report Discovery**: Configured `/sr-audit`, `/sr-export`, and `/sr-verify` prompts to automatically save completed Markdown reports directly to `docs/security-reviews/<YYYY-MM-DD>-<type>.md`, and updated downstream commands/CLI (`report`, `tasks`, `sdd propose`, `/sr-followup`, `/sr-export`, `/sr-verify`) to automatically discover and review the latest report from `docs/security-reviews/` by default.
  - **SDD Bridge & Framework Auto-Detection**: Added automatic workspace detection for OpenSpec, Spec-Kit, and Generic environments, `security-review sdd status` inspection, and `security-review sdd propose --input findings.json` to generate complete change packages (`proposal.md`, `spec.md`, `design.md`, `tasks.md`) directly from security review findings.
  - **Hybrid Findings Mode & Deterministic Generators**: Added `FindingItem` / `FindingsReport` JSON schema, plus `security-review report --input findings.json` (deterministic Markdown pentest report compiler) and `security-review tasks --input findings.json` (direct `TASK-SEC-NNN` creation/append into `tasks.md`).
  - `diff --branch <target> [base]`: Deterministic target/base syntax with strict merge-base validation.
  - Token-budgeted payloads with sensitivity prioritization (`CRITICAL` -> `HIGH` -> `MEDIUM` -> `LOW`).
  - `sync-headers --dry-run` and bounded `INDEX.md` section management.
  - Strict frontmatter schema validation (types, regex patterns, counts, export provenance).
  - Node.js engine requirement updated to `>= 22.0.0`.
- **Documentation Restructure**:
  - Modularized documentation inside `src/` with dedicated `agent-skills.md`, `cli-reference.md`, `speckit-extension.md`, `design.md`, `usage.md`, and `installation.md`.

## v1.7.0

- Upgraded repository into an installable Node.js / TypeScript CLI & Agent Toolkit (`@speckit/security-review`) alongside the Spec-Kit extension.
- Added executable binary entrypoints `security-review`, `sec-review`, and `sr`.
- Added core subcommands:
  - `diff`: Fast, parameterized git staged & branch diff extraction with security sensitivity classification and token-budgeted agent formatting.
  - `scan`: Discovery of security-relevant entrypoints, trust boundaries, and configuration files.
  - `validate`: Strict YAML frontmatter verification against `src/docs/field-registry.md`.
  - `sync-headers`: Indexing frontmatter metadata into memory tables.
- Implemented strict TypeScript (NodeNext / ESM) modules under `src/core/` and `src/cli/`.
- Added automated unit and integration test suite with Vitest.
- Maintained 100% backward compatibility with existing Spec-Kit extension manifests and commands.

## v1.6.1

- Bumped the extension version to `1.6.1`.

## v1.6.0

- Bumped the extension version to `1.6.0`.
- Integrated OWASP ASVS v4.0.3, SANS/CWE Top 25, and MITRE ATT&CK into the security review prompts.
- Added language-specific and ecosystem security checks to all prompt scopes.
- Updated the output structure and YAML frontmatter to support ASVS requirement mapping and MITRE technique mapping.

## v1.5.3

- Bumped the extension version to `1.5.3`.
- Updated release and installation references to the new tag.

## v1.5.2

- Bumped the extension version to `1.5.2`.
- Updated release and installation references to the new tag.
- Updated memory-oriented documentation to make `flash-mem` the primary integration path and keep `spec-kit-memory-hub` as the compatibility fallback.

## v1.4.9

- Added explicit instructions for agents to read specification files bypassing gitignore.

## v1.5.0

- Added YAML frontmatter header to all generated security review documents containing structured metadata: `document_type`, `review_type`, `assessment_date`, `overall_risk`, per-severity counts, `owasp_categories`, `cwe_ids`, and a static `field_summaries` dictionary.
- All 6 report-generating prompts (`audit`, `branch`, `staged`, `plan`, `tasks`, `followup`) now instruct the LLM to emit the frontmatter block before the report body and output a proposed `docs/memory/INDEX.md` routing row after the report.
- Added `docs/field-registry.md` defining every metadata field, its type, range, indexing priority, INDEX.md row format, and future SQLite Phase 1 column mapping.
- Added `docs/field-summaries.yml` as a machine-readable schema for all frontmatter fields.
- Updated `examples/example-output.md` with populated frontmatter and a sample INDEX.md row.
- Added `scripts/update-document-headers.sh` to batch-prepend frontmatter to existing review documents.
- Updated `docs/design.md` with the Document Header Strategy and two-stage retrieval flow (INDEX.md now → SQLite Phase 1 later).
- Updated `docs/usage.md` with field reference table, INDEX.md integration guide, and batch-update instructions.
- Updated `README.md` Output Format section to describe the new header and memory-hub integration.

## v1.3.1

- Bumped the extension version to `1.3.1`.
- Updated release and installation references to the new tag.
- Added the install smoke test and contribution guide.
