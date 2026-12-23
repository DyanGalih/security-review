import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { runInitCommand } from '../cli/commands/init.js';
import { runCli } from '../cli/index.js';

describe('Security Review init command', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-init-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should initialize default agents in non-interactive --yes mode', async () => {
    const result = await runInitCommand(tmpDir, { yes: true });
    expect(result.success).toBe(true);

    // Verify Antigravity skills
    const antigravitySkill = path.join(tmpDir, '.agents/skills/sr-audit/SKILL.md');
    expect(fs.existsSync(antigravitySkill)).toBe(true);
    const agContent = fs.readFileSync(antigravitySkill, 'utf8');
    expect(agContent).toContain('name: sr-audit');
    expect(agContent).toContain('description:');
    expect(agContent).toContain('author: DyanGalih');
    expect(agContent).toContain('source: https://github.com/DyanGalih/security-review');

    // Verify Claude skills
    const claudeSkill = path.join(tmpDir, '.claude/skills/sr-staged/SKILL.md');
    expect(fs.existsSync(claudeSkill)).toBe(true);

    // Verify OpenCode markdown command
    const opencodeCmd = path.join(tmpDir, '.opencode/commands/sr-audit.md');
    expect(fs.existsSync(opencodeCmd)).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, '.opencode/skills/sr-audit/SKILL.md'))).toBe(true);

    // Verify configuration template
    const configDest = path.join(tmpDir, '.security-review', 'security-review.yml');
    expect(fs.existsSync(configDest)).toBe(true);
    for (const adapter of ['resolve', 'spec-kit', 'openspec', 'generic']) {
      expect(fs.existsSync(path.join(tmpDir, '.security-review', 'adapters', `${adapter}.md`))).toBe(true);
    }

    // Verify AGENTS.md
    const agentsMd = path.join(tmpDir, 'AGENTS.md');
    expect(fs.existsSync(agentsMd)).toBe(true);
    const agentsContent = fs.readFileSync(agentsMd, 'utf8');
    expect(agentsContent).toContain('## Security Review');
  });

  it('keeps extension commands usable without the standalone adapter installation', () => {
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const manifest = fs.readFileSync(path.join(packageRoot, 'extension.yml'), 'utf8');
    const commandsDir = path.join(packageRoot, 'commands');
    for (const file of fs.readdirSync(commandsDir).filter((name) => name.endsWith('.md'))) {
      expect(manifest).toContain(`file: "commands/${file}"`);
      expect(fs.readFileSync(path.join(commandsDir, file), 'utf8')).toContain('For an extension-only Spec-Kit installation');
    }
  });

  it('should support TOML format for Gemini and YAML format for Goose', async () => {
    const result = await runInitCommand(tmpDir, {
      yes: true,
      agent: 'gemini,goose',
      commands: 'security-audit,init',
    });
    expect(result.success).toBe(true);

    const geminiCmd = path.join(tmpDir, '.gemini/commands/sr-audit.toml');
    expect(fs.existsSync(geminiCmd)).toBe(true);
    const geminiContent = fs.readFileSync(geminiCmd, 'utf8');
    expect(geminiContent).toContain('description = "Security Review: sr-audit"');
    expect(geminiContent).toContain('prompt = """');

    const gooseCmd = path.join(tmpDir, '.goose/recipes/sr-audit.yaml');
    expect(fs.existsSync(gooseCmd)).toBe(true);
    const gooseContent = fs.readFileSync(gooseCmd, 'utf8');
    expect(gooseContent).toContain('title: "sr-audit"');
  });

  it('should respect overwrite=skip mode', async () => {
    const skillPath = path.join(tmpDir, '.agents/skills/sr-audit/SKILL.md');
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, 'CUSTOM_CONTENT', 'utf8');

    await runInitCommand(tmpDir, {
      yes: true,
      agent: 'antigravity',
      commands: 'security-audit',
      overwrite: 'skip',
    });

    expect(fs.readFileSync(skillPath, 'utf8')).toBe('CUSTOM_CONTENT');
  });

  it('preserves existing adapter overrides unless replacement is explicitly requested', async () => {
    const adapter = path.join(tmpDir, '.security-review', 'adapters', 'openspec.md');
    fs.mkdirSync(path.dirname(adapter), { recursive: true });
    fs.writeFileSync(adapter, 'custom mapping\n');

    await runInitCommand(tmpDir, { yes: true, agent: 'opencode', commands: 'init' });
    expect(fs.readFileSync(adapter, 'utf8')).toBe('custom mapping\n');

    await runInitCommand(tmpDir, { yes: true, agent: 'opencode', commands: 'init', overwrite: 'replace' });
    expect(fs.readFileSync(adapter, 'utf8')).toContain('# OpenSpec Adapter');
  });

  it('should respect overwrite=keep-both mode', async () => {
    const skillPath = path.join(tmpDir, '.agents/skills/sr-audit/SKILL.md');
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, 'CUSTOM_CONTENT', 'utf8');

    await runInitCommand(tmpDir, {
      yes: true,
      agent: 'antigravity',
      commands: 'security-audit',
      overwrite: 'keep-both',
    });

    expect(fs.readFileSync(skillPath, 'utf8')).toBe('CUSTOM_CONTENT');
    const duplicatePath = path.join(tmpDir, '.agents/skills/sr-audit-2/SKILL.md');
    expect(fs.existsSync(duplicatePath)).toBe(true);
    expect(fs.readFileSync(duplicatePath, 'utf8')).toContain('name: sr-audit-2');
  });

  it('detects a legacy Codex skill directory', async () => {
    fs.mkdirSync(path.join(tmpDir, '.codex/skills'), { recursive: true });

    await runInitCommand(tmpDir, { yes: true, commands: 'security-audit' });

    expect(fs.existsSync(path.join(tmpDir, '.agents/skills/sr-audit/SKILL.md'))).toBe(true);
  });

  it('detects a legacy Antigravity skill directory', async () => {
    fs.mkdirSync(path.join(tmpDir, '.agent/skills'), { recursive: true });

    await runInitCommand(tmpDir, { yes: true, commands: 'security-audit' });

    expect(fs.existsSync(path.join(tmpDir, '.agents/skills/sr-audit/SKILL.md'))).toBe(true);
  });

  it('refreshes generated skill paths in an existing AGENTS.md', async () => {
    const agentsPath = path.join(tmpDir, 'AGENTS.md');
    fs.writeFileSync(
      agentsPath,
      '# Project Rules\n\n## Security Review\n\nRead installed security prompts and skills at:\n- `.codex/skills/*`\n\n- Existing rules\n\n## Other Rules\n\nKeep this content.\n',
      'utf8',
    );

    await runInitCommand(tmpDir, {
      yes: true,
      agent: 'codex',
      commands: 'security-audit',
    });

    const content = fs.readFileSync(agentsPath, 'utf8');
    expect(content).toContain('- `.agents/skills/*`');
    expect(content).not.toContain('- `.codex/skills/*`');
    expect(content).toContain('## Other Rules\n\nKeep this content.');
  });

  it('preserves a custom Security Review section without a generated path marker', async () => {
    const agentsPath = path.join(tmpDir, 'AGENTS.md');
    fs.writeFileSync(agentsPath, '# Project Rules\n\n## Security Review\n\nCustom rules.\n', 'utf8');

    await runInitCommand(tmpDir, {
      yes: true,
      agent: 'codex',
      commands: 'security-audit',
    });

    expect(fs.readFileSync(agentsPath, 'utf8')).toBe('# Project Rules\n\n## Security Review\n\nCustom rules.\n');
  });

  it('uses one shared native skill when Codex and Antigravity are selected', async () => {
    const result = await runInitCommand(tmpDir, {
      yes: true,
      agent: 'codex,antigravity',
      commands: 'security-audit',
    });

    const sharedSkill = path.join(tmpDir, '.agents/skills/sr-audit/SKILL.md');
    expect(fs.existsSync(sharedSkill)).toBe(true);
    expect(result.installedFiles.filter((file) => file === sharedSkill)).toHaveLength(1);
  });

  it('applies overwrite independently to OpenCode commands and skills', async () => {
    const commandPath = path.join(tmpDir, '.opencode/commands/sr-audit.md');
    const skillPath = path.join(tmpDir, '.opencode/skills/sr-audit/SKILL.md');
    fs.mkdirSync(path.dirname(commandPath), { recursive: true });
    fs.writeFileSync(commandPath, 'CUSTOM_COMMAND', 'utf8');

    await runInitCommand(tmpDir, {
      yes: true,
      agent: 'opencode',
      commands: 'security-audit',
      overwrite: 'skip',
    });

    expect(fs.readFileSync(commandPath, 'utf8')).toBe('CUSTOM_COMMAND');
    expect(fs.existsSync(skillPath)).toBe(true);

    await runInitCommand(tmpDir, {
      yes: true,
      agent: 'opencode',
      commands: 'security-audit',
      overwrite: 'replace',
    });

    expect(fs.readFileSync(commandPath, 'utf8')).not.toBe('CUSTOM_COMMAND');
    expect(fs.readFileSync(skillPath, 'utf8')).toContain('name: sr-audit');
  });

  it('ignores unsupported agent and command names without creating arbitrary paths', async () => {
    const result = await runInitCommand(tmpDir, {
      yes: true,
      agent: '../outside,not-an-agent',
      commands: '../outside',
    });

    expect(result.installedFiles.every((file) => file.startsWith(tmpDir))).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(tmpDir), 'outside'))).toBe(false);
  });

  it('should execute init command from CLI dispatcher', async () => {
    await runCli(['init', tmpDir, '--yes', '--agent', 'opencode', '--commands', 'security-review-staged']);
    const stagedCmd = path.join(tmpDir, '.opencode/commands/sr-staged.md');
    expect(fs.existsSync(stagedCmd)).toBe(true);
  });

  it('should install security-verify skill as sr-verify', async () => {
    await runCli(['init', tmpDir, '--yes', '--agent', 'antigravity', '--commands', 'security-verify']);
    const verifySkill = path.join(tmpDir, '.agents/skills/sr-verify/SKILL.md');
    expect(fs.existsSync(verifySkill)).toBe(true);
    const content = fs.readFileSync(verifySkill, 'utf8');
    expect(content).toContain('name: sr-verify');
    expect(content).toContain('Proof of Concept');
  });

  it('should migrate legacy root security-review.yml to .security-review/security-review.yml', async () => {
    const legacyConfig = path.join(tmpDir, 'security-review.yml');
    fs.writeFileSync(legacyConfig, 'custom_rule: true\n', 'utf8');

    await runInitCommand(tmpDir, { yes: true });
    const newConfig = path.join(tmpDir, '.security-review', 'security-review.yml');
    expect(fs.existsSync(newConfig)).toBe(true);
    expect(fs.readFileSync(newConfig, 'utf8')).toContain('custom_rule: true');
  });

  it('should provision payload-catalogue.md under .security-review/', async () => {
    await runInitCommand(tmpDir, { yes: true, agent: 'antigravity', commands: 'security-audit' });
    const catalogueDest = path.join(tmpDir, '.security-review', 'payload-catalogue.md');
    expect(fs.existsSync(catalogueDest)).toBe(true);
    expect(fs.readFileSync(catalogueDest, 'utf8')).toContain('## A01:');
  });
});
