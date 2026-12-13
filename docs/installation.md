# Installation Guide

`security-review` is distributed as both an **installable developer CLI & agent toolkit** and a **Spec-Kit extension**.

## 1. Prerequisites

- **Node.js**: `>= 22.0.0`
- **Git**: Installed and available in `$PATH`

---

## 2. Developer CLI & Agent Toolkit (Standalone)

### Global Installation

```bash
# Using npm
npm install -g security-review

# Using pnpm
pnpm add -g security-review
```

### Updating an npm Global Installation

The self-update command supports installations made globally with npm:

```bash
# Interactive update
security-review update

# Non-interactive update
security-review update --yes
```

The command does not update pnpm or other package-manager installations. Those
installations must be updated with their original package manager.

If npm reports a permission failure, configure a writable npm global prefix or ask
an administrator to repair the installation; the command never invokes `sudo`.
For registry or network failures, check access to `registry.npmjs.org` and retry.

### Instant Execution with npx (Temporary / Non-Global)

`npx` downloads and runs `security-review` from npm's temporary cache—it does **not** install the CLI globally or add `security-review` to your global `PATH`. For persistent CLI usage and `security-review update`, use [Global Installation](#global-installation) above.

```bash
# Staged changes review for current commit
npx security-review diff --staged

# Discover security entrypoints
npx security-review scan

# Validate report metadata against schema
npx security-review validate path/to/report.md
```

---

## 3. Install as Spec-Kit Extension

In the Spec-Kit workflow, the `specify` CLI installs and manages extensions, and the installed commands are executed directly from your AI agent session.

### From a curated catalog containing this extension
```bash
cd /path/to/spec-kit-project
specify extension add security-review
```

### From GitHub Release
```bash
specify extension add security-review --from \
  https://github.com/DyanGalih/security-review/archive/refs/tags/v2.2.1.zip
```

### Local Development Link
```bash
git clone https://github.com/DyanGalih/security-review.git ~/src/security-review
cd /path/to/spec-kit-project
specify extension add --dev ~/src/security-review/src
```

---

## 4. OpenSpec-Compatible Standalone Installation

Install the CLI, then run `security-review init .` in the OpenSpec project. The installer copies adapter maps to `.security-review/adapters/`; no Spec-Kit manifest is used. Select a change before running artifact-dependent commands when several are active.

## 5. Verify Installation

Check CLI availability:
```bash
security-review --version
# or
sec-review --version
# or
sr --version
```

Check Spec-Kit extension registration only if installed through `specify`:
```bash
specify extension list
```

---

## Related Documentation
- [Main README](../README.md)
- [CLI Reference](cli-reference.md)
- [Agent Skills](agent-skills.md)
- [Spec-Kit Extension Guide](speckit-extension.md)
