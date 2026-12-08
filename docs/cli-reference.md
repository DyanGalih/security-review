# CLI Reference

> Detailed reference for the `security-review` command-line interface.

---

## 1. Overview

The `security-review` CLI (aliases: `sec-review`, `sr`) provides fast, local git diff extraction, security entrypoint discovery, frontmatter schema validation, and memory index synchronization.

```bash
security-review <command> [options]
```

---

## 2. Prerequisites
- **Node.js**: `>= 22.0.0`
- **Git**: Installed and available on `$PATH`

---

## 3. Commands

`security-review.yml` is a prompt policy for agent review commands. CLI `diff` and `scan` do not automatically apply its exclusions, severity thresholds, or false-positive records; reviewers must report which settings they used and revalidate suppressions.
Full-project audits include dependency lockfiles by default. If a review explicitly excludes one, record that supply-chain coverage limitation.

### `init`
Installs Security Review prompt templates, adapter maps under `.security-review/adapters/`, and configuration in the target workspace for selected AI coding agents. This standalone installer does not install a Spec-Kit extension.

```bash
# Interactive setup in current directory
security-review init

# Non-interactive installation for Antigravity and Claude Code
security-review init . --yes --agent antigravity,claude

# Install for all supported agents
security-review init /path/to/project --yes --agent all

# Specify individual commands and overwrite behavior
security-review init . --yes --agent cursor-agent,opencode --commands security-audit,security-review-staged --overwrite replace
```

**Options:**
- `target`: Target workspace directory path (default: `.`).
- `-y, --yes`: Non-interactive mode (uses defaults or supplied flags without prompting).
- `--agent <names>`: Comma-separated list of agent keys (`antigravity`, `claude`, `cursor-agent`, `opencode`, `codex`, `copilot`, `gemini`, `windsurf`, `cline`, etc., or `all`).
- `--commands <list>`: Comma-separated list of command keys (`security-audit`, `security-review-staged`, `security-review-branch`, `security-review-plan`, `security-review-tasks`, `security-review-followup`, `security-review-apply`, `security-review-export`, `security-verify`, `init`, or `all`).
- `--overwrite <mode>`: Prompt overwrite strategy (`replace` | `skip` | `keep-both`); prompts default to `replace`. Existing local adapter maps are preserved unless `replace` is explicitly requested.

---

### `update`
Updates a global npm installation to the latest exact version published for `security-review`.

```bash
# Interactive update
security-review update

# Non-interactive update
security-review update --yes
```

This command supports npm global installations only. It requires confirmation before
installation unless `--yes` is supplied, uses the official npm registry, and reports
registry, permission, or unsupported-installation failures without claiming success.
For permission failures, use a writable npm global prefix or ask an administrator to
repair the installation; the command never escalates privileges. For registry failures,
check network or proxy access to `registry.npmjs.org` and retry.

---

### `diff`
Extracts git changes, categorizes security sensitivity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), and formats context payloads for AI agents.

```bash
# Staged changes only (default)
security-review diff --staged

# Branch diff: compare target branch against default repository base (main)
security-review diff --branch feature/auth

# Branch diff: compare target branch against explicit base branch
security-review diff --branch feature/auth develop

# Structured token budget: bounds output to 4,000 tokens, prioritizing Critical/High files
security-review diff --staged --budget 4000

# JSON output payload for programmatic agent integration
security-review diff --branch feature/auth --json
```

**Options:**
- `--staged`: Analyzes currently staged changes (`git diff --cached`).
- `--branch <target> [base]`: Compares `<target>` against `[base]` (or default base branch). Exits with an error if ref or merge-base resolution fails.
- `--budget <tokens>`: Positive integer bounding the output size by omitting lowest-priority files first.
- `--json`: Formats output as structured JSON.

---

### `scan`
Discovers candidate security-sensitive entrypoints (authentication handlers, persistence migrations, payment routes, and configurations) based on path-name heuristics.

```bash
# Scan current working directory
security-review scan

# Scan custom directory
security-review scan --path ./src/api

# JSON output
security-review scan --json
```

> ℹ️ **Path-name Heuristic**: `scan` identifies candidate surfaces using file naming patterns. It is not a static analysis (SAST) or vulnerability scanner; findings require agent or human review.

---

### `report`
Compiles raw JSON findings emitted by AI agents or scanners into a formal Markdown security report with risk summaries, executive metrics, and technical breakdowns.

```bash
# Generate report from findings.json and save to docs/security-reviews/ automatically
security-review report --input findings.json

# Save report to specific custom path
security-review report --input findings.json --output docs/custom-report.md

# Output formatted JSON report
security-review report --input findings.json --format json

# Print report to stdout
security-review report --input findings.json --output -

# Gate a CI job: write the report, then exit 2 if any finding is HIGH or above
npx security-review report --input findings.json --fail-on high
```

**Options:**
- `--input <file>`: Path to the JSON findings file (required).
- `--output <file>`: Target output file path (default: `docs/security-reviews/<YYYY-MM-DD>-security-report.md`, or `-` for stdout).
- `--format <fmt>`: `markdown` (default) or `json`.
- `--fail-on <severity>`: opt-in CI gate. One of `critical`, `high`, `medium`, `low`, `informational` (any case). The report is written as usual; then the command exits `2` if at least one finding is at or above that severity, and `0` otherwise. Every finding counts, whatever its `verificationStatus`. `--fail-on=high` works too. `--fail-on` requires `--input <file>`, so the gate always reads the file the job names, never one found in the workspace; an `--input` value that starts with `-` (other than `-` for stdin) counts as missing. `--fail-on` on any other command exits `1`. An unknown or missing value, a missing `--input`, or `--fail-on` given more than once exits `1` before anything is written; there is no default threshold. If a CI log has no `[report gate]` line, the gate did not run: check the flag's spelling, because unknown flags are ignored. With the flag, one line goes to stderr, for example:

  ```
  [report gate]: FAILED --fail-on high: 2 finding(s) at or above HIGH (CRITICAL 1, HIGH 1); 3 coverage entries need follow-up; coverage incomplete
  ```

  It states the `needs_follow_up` coverage count and, when coverage is incomplete, says so; neither changes the exit code. stdout stays the report alone with `--output -`.

**Validation:** findings JSON is validated before rendering (shared with `tasks` and `sdd propose`). Each finding must carry `confidence` (`high`/`medium`/`low`), `confidenceRationale` when not `high`, `counterevidence`, and `severityChangeConditions`; `coverage[]` entries need `surface`, `riskArea`, an allowed `outcome`, and `evidence` for `ruled_out`/`not_applicable`/`needs_follow_up`; `coverage_complete: false` needs non-empty `coverage_caveats`. Every error is printed to stderr and the command exits 1. A finding with none of the four closure fields is legacy: it renders with `not recorded` and one warning per absent field on stderr. Absent `coverage_complete` renders as `false` with the caveat `completeness not recorded`.

---

### `tasks`
Converts raw JSON findings into `TASK-SEC-NNN` remediation checklist items and optionally appends them directly to `tasks.md`.

```bash
# Output tasks to stdout
security-review tasks --input findings.json

# Generate new tasks file
security-review tasks --input findings.json --target tasks.md

# Append findings to existing tasks.md
security-review tasks --input findings.json --target tasks.md --append
```

**Options:**
- `--input <file>`: Path to the JSON findings file (required).
- `--target <file>`: Explicit task artifact path. If omitted, the legacy CLI guesses an active target; specify it when several changes or features exist.
- `--append`: Appends tasks to existing file without overwriting.

---

### `sdd`
Provides SDD framework auto-detection and automated change proposal generation from security findings.

#### `sdd status`
Inspects workspace and heuristically identifies an SDD framework (`OpenSpec`, `Spec-Kit`, or `Generic`). The legacy CLI may select the first OpenSpec change; select concrete artifact paths before writes.

```bash
# Display framework status
security-review sdd status

# Output as JSON
security-review sdd status --json
```

#### `sdd propose`
Generates draft SDD change files from findings JSON. This legacy operation does not validate the generated artifacts against the selected SDD schema and may overwrite an existing change; inspect its target and validate drafts before use.

```bash
# Auto-detect framework and generate remediation change package
security-review sdd propose --input findings.json

# Explicitly create OpenSpec change with custom name
security-review sdd propose --input findings.json --framework openspec --name fix-auth-sqli
```

---

### `validate`
Validates report YAML frontmatter headers against the schema dictionary in `field-registry.md`.

```bash
# Validate a single report
security-review validate docs/security-reviews/2026-08-19-auth.md

# JSON output
security-review validate report.md --json
```

Enforces:
- `document_type: security-review`
- `review_type` is one of `audit`, `branch`, `staged`, `plan`, `tasks`, `followup`, `export`, `verify`
- `coverage_complete` is present and boolean; `coverage_caveats` is a non-empty list when it is `false`
- Canonical risk levels (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `INFORMATIONAL`, `NONE`)
- Non-negative integer count totals
- ISO date formats (`YYYY-MM-DD`)
- Standard identifier patterns (OWASP `A01-A10`, CWE `CWE-\d+`, version-qualified ASVS `v5.0.0-1.2.5` or legacy `V2.1.1`, MITRE `T\d+`)
- Export provenance fields for `review_type: export` (`assessment_kind`, `source_artifacts`, `commit_or_branch`)

---

### `cvss`
Scores a CVSS 4.0 vector with FIRST's reference algorithm: the MacroVector lookup table and its interpolation, ported from FIRST's calculator (see [Third-Party Notices](third-party-notices.md)).

```bash
security-review cvss CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N
# Score: 9.3 (Critical, CVSS-B)
# CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N

security-review cvss <vector> --json
# {"vector":"CVSS:4.0/...","score":9.3,"rating":"Critical","nomenclature":"CVSS-B","macroVector":"000200"}
```

- The vector must start with `CVSS:4.0`, list metrics in the specification's order, include all eleven Base metrics, use only each metric's own values (case-sensitive), not repeat a metric, and be at most 256 printable ASCII characters. Missing metrics are not filled in.
- Unset or `X` Threat and Environmental metrics take FIRST's defaults (`E` as `A`; `CR`, `IR`, `AR` as `H`); a modified metric other than `X` replaces its Base metric. Supplemental metrics are validated but do not change the score.
- `--json` fields (a stable contract): `vector` (the input rebuilt in specification order without `X` values), `score` (number), `rating` (`None`, `Low`, `Medium`, `High`, `Critical`), `nomenclature` (`CVSS-B`, `CVSS-BT`, `CVSS-BE`, `CVSS-BTE`), `macroVector` (six digits).
- An invalid vector, a missing or extra vector, or an unknown option prints `[cvss error]: <reason>` to stderr, nothing to stdout, and exits `1`. The reason never repeats the input. The command writes no files.

---

### `sync-headers`
Scans valid security report frontmatters and synchronizes a managed table in `docs/memory/INDEX.md`.

```bash
# Preview table rows without modifying files
security-review sync-headers --docs docs/security-reviews/ --dry-run

# Update managed INDEX section (preserves unrelated content)
security-review sync-headers --docs docs/security-reviews/ --index docs/memory/INDEX.md
```

Managed Section Format in `INDEX.md`:
```markdown
<!-- MANAGED: SECURITY_REVIEWS -->
| Date | Scope | Risk | Findings | File |
|---|---|---|---|---|
| 2026-08-19 | branch | **HIGH** | 4 | [2026-08-19-auth.md](2026-08-19-auth.md) |
<!-- /MANAGED: SECURITY_REVIEWS -->
```

---

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success. |
| `1` | Failure, including invalid findings JSON and an invalid `--fail-on` value. |
| `2` | `report --fail-on` found at least one finding at or above the threshold. Returned only when `--fail-on` is given. |

---

## Related Documentation
- [Main README](../README.md)
- [Installation Guide](installation.md)
- [Agent Skills](agent-skills.md)
- [Spec-Kit Extension Guide](speckit-extension.md)
- [Field Registry](field-registry.md)
