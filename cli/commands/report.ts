import fs from 'node:fs';
import path from 'node:path';
import { generateMarkdownReport } from '../../core/generator.js';
import { loadFindingsForCli } from '../loader.js';
import { FindingsReport, SeverityGateResult } from '../../core/types.js';
import { evaluateSeverityGate, parseSeverityThreshold } from '../../core/gate.js';
import { FINDING_SEVERITIES } from '../../core/schema.js';

export interface ReportCommandOptions {
  input?: string;
  output?: string;
  format?: 'markdown' | 'json';
  /** `--fail-on` value; undefined when the flag is absent. */
  failOn?: string;
}

export async function executeReportCommand(options: ReportCommandOptions): Promise<void> {
  const threshold = options.failOn === undefined ? undefined : parseSeverityThreshold(options.failOn);
  if (options.failOn !== undefined && !threshold) {
    const allowed = FINDING_SEVERITIES.map((severity) => severity.toLowerCase()).join(', ');
    console.error(`[report error]: --fail-on must be one of ${allowed}`);
    process.exit(1);
  }
  // Without --input the loader picks a findings file already in the workspace, which a pull request
  // can replace; a gate must read the file the job names. An option in the value's place (an empty,
  // unquoted CI variable: `--input --fail-on high`) is a missing value, not a file name; `-` is stdin.
  const input = options.input;
  if (threshold && (!input || (input.startsWith('-') && input !== '-'))) {
    console.error('[report error]: --fail-on requires --input <file>');
    process.exit(1);
  }

  const parsed = loadFindingsForCli(options.input, 'report');
  const reportData: FindingsReport = {
    ...parsed.report,
    document_type: parsed.report.document_type || 'security-review',
    review_type: parsed.report.review_type || 'audit',
  };

  const format = options.format || 'markdown';
  let outputContent: string;

  if (format === 'json') {
    outputContent = JSON.stringify(reportData, null, 2);
  } else {
    outputContent = generateMarkdownReport(reportData);
  }

  if (options.output === '-') {
    console.log(outputContent);
  } else {
    const dateStr = reportData.assessment_date || new Date().toISOString().split('T')[0];
    const targetPath = options.output ? path.resolve(options.output) : path.resolve('docs', 'security-reviews', `${dateStr}-security-report.md`);

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, outputContent, 'utf8');
    console.log(`✓ Report generated at ${path.relative(process.cwd(), targetPath)} (${reportData.findings.length} findings)`);
  }

  if (!threshold) return;
  const gate = evaluateSeverityGate(parsed.report, threshold);
  console.error(gateNotice(gate, options.failOn ?? ''));
  // exitCode, not process.exit(2): a report printed to stdout must be flushed before the process ends.
  if (gate.failed) process.exitCode = 2;
}

/** One stderr line; fixed wording so scripts can match it. */
function gateNotice(gate: SeverityGateResult, flagValue: string): string {
  const counts = FINDING_SEVERITIES.filter((severity) => gate.bySeverity[severity])
    .map((severity) => `${severity} ${gate.bySeverity[severity]}`)
    .join(', ');
  let line = `[report gate]: ${gate.failed ? 'FAILED' : 'passed'} --fail-on ${flagValue.toLowerCase()}: `;
  line += `${gate.atOrAbove} finding(s) at or above ${gate.threshold}${counts ? ` (${counts})` : ''}; `;
  line += `${gate.followUps} coverage entries need follow-up`;
  if (gate.coverageIncomplete) line += '; coverage incomplete';
  return line;
}
