<p align="center">
  <img src="landing/new_logo.png" alt="Security Review logo" width="360">
</p>

# 🔒 Security Review

> Continuous whitebox security auditing, OWASP governance, and token-optimized developer CLI & AI Agent toolkit.

[![Version](https://img.shields.io/badge/version-2.2.1-22c55e)](package.json)
[![OWASP](https://img.shields.io/badge/OWASP-2025-ef4444)](https://owasp.org/Top10/)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b)](LICENSE)
[![Spec Kit](https://img.shields.io/badge/Spec%20Kit-compatible-2563eb)](docs/speckit-extension.md)
[![Live Showcase](https://img.shields.io/badge/🌐%20Showcase-GitHub%20Pages-06B6D4)](https://dyangalih.github.io/security-review/)

---

## What Is Security Review?

`security-review` is a modern **whitebox security review toolkit** designed for AI-assisted development workflows and automated CI/CD pipelines.

- **Developer CLI Accelerator**: Fast git diff extraction, security entrypoint discovery, and report frontmatter validation.
- **AI Agent Skills**: Pre-engineered prompt contracts for full audits, staged reviews, branch diffs, plan reviews, and remediation tasks.
- **Spec-Kit Extension**: Separate extension commands (`speckit.security-review.*`) and optional lifecycle hooks; the standalone CLI installer is not required.

---

## 🌐 Interactive Showcase

Explore the interactive product showcase highlighting CLI terminal workflows, AI agent slash commands, and OWASP governance:
- **Live Hosted Site**: [dyangalih.github.io/security-review](https://dyangalih.github.io/security-review/)
- **Local Showcase File**: [landing/index.html](landing/index.html)

---

## ⚡ Quickstart

### 1. Install Globally & Initialize Your AI Coding Assistant (One-Time Setup)

```bash
# Install the CLI globally
npm install -g security-review

# Provision skills and governance config into your workspace
security-review init
```

> Prefer a one-off run without installing globally? `npx security-review init` works for initialization, but `npx` runs from a temporary cache—it does not install `security-review` globally or enable `security-review update`. See the [Installation Guide](docs/installation.md) for `pnpm` and upgrade options.

Automatically detects and configures slash commands for **Antigravity**, **Claude Code**, **Cursor**, **OpenCode**, **Codex**, **Gemini**, and **Goose**.

Native skills are installed in each agent's project directory: OpenCode uses
`.opencode/skills/`, Codex and Antigravity share `.agents/skills/`, and Claude
Code uses `.claude/skills/`. OpenCode slash commands remain under
`.opencode/commands/`.

Non-interactive initialization also recognizes legacy `.codex/skills/` and
`.agent/skills/` directories while writing new skills to `.agents/skills/`.

### 2. Run in Your AI Agent

Execute slash commands directly inside your AI coding assistant:

- **Pre-commit review**: Run `/sr-staged` to audit staged git changes before committing.
- **Full repository audit**: Run `/sr-audit` to evaluate the codebase against the OWASP 2025 standard.
- **Branch / PR review**: Run `/sr-branch` to review security regressions against the destination branch.

> [!TIP]
> No separate LLM API keys are required. All security reasoning and threat modeling run directly within your AI assistant's session. For advanced standalone utilities, see the [CLI Reference](docs/cli-reference.md).

---

## 🤖 AI Agent Skill Integration

Use Security Review directly with AI coding assistants (Antigravity, Claude Code, Cursor, OpenCode, Codex):

| Slash Command | Skill ID | Development Phase | Purpose |
|---|---|---|---|
| `/sr-audit` | `sr-audit` | Milestone / Audit | Full repository security audit across all OWASP categories. |
| `/sr-staged` | `sr-staged` | Pre-commit | Focused security review of staged changes (`git diff --cached`). |
| `/sr-branch` | `sr-branch` | Feature / PR | Review security risks introduced by the current feature branch. |
| `/sr-plan` | `sr-plan` | Technical Design | Review technical plan for trust boundaries and security gaps. |
| `/sr-tasks` | `sr-tasks` | Strategy & Tasks | Verify that security requirements are sequenced in implementation tasks. |
| `/sr-followup` | `sr-followup` | Triage | Convert security findings into actionable remediation tasks. |
| `/sr-apply` | `sr-apply` | Remediation | Automatically apply approved security fixes to `tasks.md` and `plan.md`. |
| `/sr-export` | `sr-export` | Formal Report | Export formal Executive and Technical Pentest Report. |
| `/sr-verify` | `sr-verify` | Verification & PoC | Re-verify findings, test client-side exploitability with Playwright E2E, and generate PoCs. |
| `/sr-init` | `sr-init` | Onboarding | Initialize or update the project Security Constitution. |

👉 For full details on prompt contracts and agent workflows, see [Agent Skills Guide](docs/agent-skills.md).

---

## 🔌 Spec-Kit Extension (Backward Compatibility)

If you are using [Spec-Kit](https://spec-kit.dev), Security Review can be added as an extension:

```bash
specify extension add security-review --from https://github.com/DyanGalih/security-review/archive/refs/tags/v2.2.1.zip
```

Extension command IDs use `speckit.security-review.*`; the hooks are optional. Installing by name requires a catalog that contains this extension. OpenSpec projects use the standalone `security-review init` installer and bundled adapters.

👉 See the complete [Spec-Kit Extension Guide](docs/speckit-extension.md) for lifecycle hook configuration and command mappings.

---

## 📚 Documentation Index

- [Installation Guide](docs/installation.md) — Comprehensive install options
- [CLI Reference](docs/cli-reference.md) — Command-line subcommands & flags
- [Agent Skills Guide](docs/agent-skills.md) — AI Agent workflows & prompt engineering
- [Spec-Kit Extension Guide](docs/speckit-extension.md) — Spec-Kit integration & backward compatibility
- [Field Registry](docs/field-registry.md) — YAML frontmatter schema dictionary
- [Usage & Lifecycle](docs/usage.md) — End-to-end security review workflows

---

## License & Repository

- **Repository**: [https://github.com/DyanGalih/security-review](https://github.com/DyanGalih/security-review)
- **License**: MIT © DyanGalih

## Acknowledgments

Security Review is inspired in part by the security-auditing approaches in [Strix](https://github.com/usestrix/strix) (Apache-2.0) and [Cloudflare's security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT). These projects are independently licensed; Security Review remains MIT-licensed under its own [LICENSE](LICENSE).
