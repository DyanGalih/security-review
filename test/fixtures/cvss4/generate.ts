// Hand-run fixture generator for the CVSS 4.0 port. Never run by tests or CI.
//
//   npx tsx test/fixtures/cvss4/generate.ts <reference-dir> fixtures   base-only.json, stratified.json
//   npx tsx test/fixtures/cvss4/generate.ts <reference-dir> proof      proof.json
//   npx tsx test/fixtures/cvss4/generate.ts <saved-page> examples      examples.json
//
// <reference-dir> holds FIRST's calculator files at the pinned commit. Every file is checked
// against the git blob id and SHA-256 in reference-pin.json before anything runs, and exactly the
// checked bytes are evaluated. node:vm only keeps the reference's implicit globals apart; it is
// not a security boundary. The hash check is the control.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CVSS4_METRICS, CVSS4_BASE_METRICS } from '../../../core/cvss-lookup.js';
import { scoreCvss4, CvssInternalError } from '../../../core/cvss.js';
import {
  BASE_ONLY_COUNT,
  EFFECTIVE_COUNT,
  EFFECTIVE_VALUES,
  baseOnlyPairs,
  effectiveAt,
  pass1Pairs,
  pass2Pairs,
  referenceInput,
  toVector,
  digestLine,
  mulberry32,
  type Pair,
} from './encoding.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../../..');
const PIN_PATH = path.join(HERE, 'reference-pin.json');
const EVALUATED = ['metrics.js', 'cvss_lookup.js', 'max_severity.js', 'max_composed.js', 'cvss_score.js'];
const PINNED = [...EVALUATED, 'LICENSE'];
const SEED = 20261204;
const PORT_FILES = ['core/cvss.ts', 'core/cvss-lookup.ts', 'test/fixtures/cvss4/encoding.ts', 'test/fixtures/cvss4/recheck.ts'];

interface Pin {
  repository: string;
  commit: string;
  files: Record<string, { blob: string; sha256: string }>;
}

type ReferenceFiles = Record<string, Uint8Array>;

interface Reference {
  score(pairs: readonly Pair[]): { score: number; macroVector: string };
  macroKeys: string[];
  maxComposed: unknown;
}

const readPin = (): Pin => JSON.parse(fs.readFileSync(PIN_PATH, 'utf8')) as Pin;

/** Reads every pinned file once; a missing file stops the run. */
function readReferenceFiles(dir: string): ReferenceFiles {
  const files: ReferenceFiles = {};
  for (const name of PINNED) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) throw new Error(`reference file missing: ${name}`);
    files[name] = new Uint8Array(fs.readFileSync(file));
  }
  return files;
}

const gitBlobId = (bytes: Uint8Array): string =>
  crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const sha256 = (bytes: Uint8Array | string): string => crypto.createHash('sha256').update(bytes).digest('hex');

/** The one reference loader every mode uses: check every file, then evaluate exactly those bytes. */
function loadReference(files: ReferenceFiles, pin: Pin): Reference {
  for (const name of PINNED) {
    const bytes = files[name];
    const expected = pin.files[name];
    if (!bytes || !expected) throw new Error(`reference file missing: ${name}`);
    if (gitBlobId(bytes) !== expected.blob || sha256(bytes) !== expected.sha256) {
      throw new Error(`reference file does not match the pinned commit: ${name}`);
    }
  }
  const context = vm.createContext({});
  for (const name of EVALUATED) {
    vm.runInContext(Buffer.from(files[name]).toString('utf8'), context, { filename: name });
  }
  const run = vm.runInContext(
    '(function (selected) { const mv = macroVector(selected); return [mv, cvss_score(selected, cvssLookup_global, maxSeverity, mv)]; })',
    context
  ) as (input: Record<string, string>) => [string, number];
  const macroKeys = (vm.runInContext('Object.keys(cvssLookup_global)', context) as string[]).slice().sort();
  const maxComposed = vm.runInContext('JSON.parse(JSON.stringify(maxComposed))', context) as unknown;
  return {
    score(pairs) {
      const input = referenceInput(pairs);
      if (Object.keys(input).length !== CVSS4_METRICS.size) throw new Error('reference input is incomplete');
      const [macroVector, score] = run(input);
      return { score, macroVector };
    },
    macroKeys,
    maxComposed,
  };
}

const hex = (n: number, width: number): string => n.toString(16).padStart(width, '0');

function writeJson(name: string, value: unknown): void {
  fs.writeFileSync(path.join(HERE, name), `${JSON.stringify(value, null, 1)}\n`);
}

// ---------------------------------------------------------------- fixtures

function pairsFromRecord(values: Record<string, string>): Pair[] {
  const pairs: Pair[] = [];
  for (const name of CVSS4_METRICS.keys()) {
    const v = values[name];
    if (v !== undefined && v !== 'X') pairs.push([name, v]);
  }
  return pairs;
}

function randomBase(random: () => number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of CVSS4_BASE_METRICS) {
    const list = CVSS4_METRICS.get(name) ?? [];
    out[name] = list[Math.floor(random() * list.length)];
  }
  return out;
}

const nonX = (name: string): string[] => (CVSS4_METRICS.get(name) ?? []).filter((v) => v !== 'X');

/** The stratified set: see design D7. Values for each vector come only from the reference. */
function stratifiedVectors(reference: Reference): Pair[][] {
  const random = mulberry32(SEED);
  const sets: Pair[][] = [];

  // Every non-X combination of E, CR, IR, AR, VC, VI, VA (2,187), other Base metrics seeded.
  const names = ['E', 'CR', 'IR', 'AR', 'VC', 'VI', 'VA'];
  const lists = names.map(nonX);
  const total = lists.reduce((n, l) => n * l.length, 1);
  for (let index = 0; index < total; index++) {
    const values = randomBase(random);
    let rest = index;
    for (let i = names.length - 1; i >= 0; i--) {
      values[names[i]] = lists[i][rest % lists[i].length];
      rest = Math.floor(rest / lists[i].length);
    }
    sets.push(pairsFromRecord(values));
  }

  // Every value of every modified metric over a differing Base value, three backgrounds each.
  for (const base of CVSS4_BASE_METRICS) {
    for (const value of nonX(`M${base}`)) {
      for (let k = 0; k < 3; k++) {
        const values = randomBase(random);
        const others = (CVSS4_METRICS.get(base) ?? []).filter((v) => v !== value);
        values[base] = others[Math.floor(random() * others.length)];
        values[`M${base}`] = value;
        sets.push(pairsFromRecord(values));
      }
    }
  }

  // MSI:S and MSA:S, alone and together.
  const extras: Record<string, string>[] = [{ MSI: 'S' }, { MSA: 'S' }, { MSI: 'S', MSA: 'S' }];
  for (const extra of extras) {
    for (let k = 0; k < 5; k++) sets.push(pairsFromRecord({ ...randomBase(random), ...extra }));
  }

  // Every value of every Supplemental metric.
  for (const name of ['S', 'AU', 'R', 'V', 'RE', 'U']) {
    for (const value of nonX(name)) sets.push(pairsFromRecord({ ...randomBase(random), [name]: value }));
  }

  // For each MacroVector, a vector equal to each candidate maximal vector, composed as the
  // reference composes them; SI:S or SA:S are written as MSI:S or MSA:S over Base H.
  const composed = reference.maxComposed as Record<string, Record<string, unknown>>;
  const seen = new Set<string>();
  for (const mv of reference.macroKeys) {
    const eq3 = composed.eq3[mv[2]] as Record<string, string[]> | undefined;
    const parts = [
      composed.eq1[mv[0]] as string[] | undefined,
      composed.eq2[mv[1]] as string[] | undefined,
      eq3?.[mv[5]],
      composed.eq4[mv[3]] as string[] | undefined,
      composed.eq5[mv[4]] as string[] | undefined,
    ];
    if (parts.some((p) => p === undefined)) throw new Error('reference has no maximal vector for a MacroVector');
    const [a, b, c, d, e] = parts as string[][];
    for (const p1 of a) for (const p2 of b) for (const p3 of c) for (const p4 of d) for (const p5 of e) {
      const text = p1 + p2 + p3 + p4 + p5;
      if (seen.has(text)) continue;
      seen.add(text);
      const values: Record<string, string> = {};
      for (const part of text.split('/').filter(Boolean)) {
        const [k, v] = part.split(':');
        values[k] = v;
      }
      for (const name of ['SI', 'SA']) {
        if (values[name] === 'S') {
          values[name] = 'H';
          values[`M${name}`] = 'S';
        }
      }
      sets.push(pairsFromRecord(values));
    }
  }
  return sets;
}

function fixturesMode(reference: Reference, pin: Pin): void {
  let encoded = '';
  for (let i = 0; i < BASE_ONLY_COUNT; i++) {
    const r = reference.score(baseOnlyPairs(i));
    const index = reference.macroKeys.indexOf(r.macroVector);
    if (index < 0 || !Number.isFinite(r.score)) throw new Error(`reference result out of range at Base-only ${i}`);
    encoded += hex(Math.round(r.score * 10), 2) + hex(index, 3);
  }
  const stratified = stratifiedVectors(reference).map((pairs) => {
    const r = reference.score(pairs);
    if (!Number.isFinite(r.score)) throw new Error('reference score is not finite');
    return [toVector(pairs), r.score, r.macroVector] as const;
  });
  writeJson('base-only.json', { commit: pin.commit, count: BASE_ONLY_COUNT, encoding: 'hex2(round(score*10)) + hex3(index in sorted MacroVectors)', scores: encoded });
  writeJson('stratified.json', { commit: pin.commit, seed: SEED, count: stratified.length, vectors: stratified });
  console.log(`base-only: ${BASE_ONLY_COUNT}; stratified: ${stratified.length}`);
}

// ---------------------------------------------------------------- proof

const lfSha256 = (rel: string): string => sha256(fs.readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n'));

/** Worker: scores a range of pass 1 with the reference into shared arrays. */
function proofWorker(): void {
  const data = workerData as { files: ReferenceFiles; pin: Pin; start: number; end: number; scores: SharedArrayBuffer; macros: SharedArrayBuffer };
  const reference = loadReference(data.files, data.pin);
  const scores = new Uint8Array(data.scores);
  const macros = new Uint16Array(data.macros);
  for (let i = data.start; i < data.end; i++) {
    const r = reference.score(pass1Pairs(effectiveAt(i)));
    const index = reference.macroKeys.indexOf(r.macroVector);
    scores[i] = Number.isFinite(r.score) ? Math.round(r.score * 10) : 255;
    macros[i] = index < 0 ? 0xffff : index;
    if ((i - data.start) % 200_000 === 0) parentPort?.postMessage({ progress: i - data.start, of: data.end - data.start });
  }
  parentPort?.postMessage({ done: true });
}

async function proofMode(files: ReferenceFiles, pin: Pin, reference: Reference): Promise<void> {
  const product = Object.values(EFFECTIVE_VALUES).reduce((n, l) => n * l.length, 1);
  if (product !== EFFECTIVE_COUNT) throw new Error('enumeration count changed');
  const scores = new SharedArrayBuffer(EFFECTIVE_COUNT);
  const macros = new SharedArrayBuffer(EFFECTIVE_COUNT * 2);
  const threads = Math.max(1, Math.min(8, os.availableParallelism() - 1));
  const chunk = Math.ceil(EFFECTIVE_COUNT / threads);
  const started = Date.now();
  await Promise.all(
    Array.from({ length: threads }, (_, t) => {
      const start = t * chunk;
      const end = Math.min(EFFECTIVE_COUNT, start + chunk);
      return new Promise<void>((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: { files, pin, start, end, scores, macros } });
        worker.on('message', (m: { progress?: number; of?: number; done?: boolean }) => {
          if (t === 0 && m.progress !== undefined) console.log(`reference: ${m.progress}/${m.of} (${Math.round((Date.now() - started) / 1000)}s)`);
          if (m.done) resolve();
        });
        worker.on('error', reject);
        worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited ${code}`))));
      });
    })
  );
  const refScores = new Uint8Array(scores);
  const refMacros = new Uint16Array(macros);

  const refDigest = crypto.createHash('sha256');
  const pass1Digest = crypto.createHash('sha256');
  const pass2Digest = crypto.createHash('sha256');
  let differences = 0;
  let internal = 0;
  for (let i = 0; i < EFFECTIVE_COUNT; i++) {
    if (refScores[i] === 255 || refMacros[i] === 0xffff) throw new Error(`reference result out of range at ${i}`);
    const refScore = refScores[i] / 10;
    const refMacro = reference.macroKeys[refMacros[i]];
    refDigest.update(digestLine(refScore, refMacro));
    const combination = effectiveAt(i);
    for (const [pairs, digest] of [[pass1Pairs(combination), pass1Digest], [pass2Pairs(combination), pass2Digest]] as const) {
      try {
        const r = scoreCvss4(toVector(pairs));
        digest.update(digestLine(r.score, r.macroVector));
        if (r.score !== refScore || r.macroVector !== refMacro) {
          if (differences < 5) console.error(`difference: ${toVector(pairs)} port ${r.score} ${r.macroVector} reference ${refScore} ${refMacro}`);
          differences++;
        }
      } catch (err) {
        if (!(err instanceof CvssInternalError)) throw err;
        internal++;
      }
    }
    if (i % 1_000_000 === 0) console.log(`port: ${i}/${EFFECTIVE_COUNT} (${Math.round((Date.now() - started) / 1000)}s)`);
  }
  const digest = refDigest.digest('hex');
  const d1 = pass1Digest.digest('hex');
  const d2 = pass2Digest.digest('hex');
  if (differences > 0 || internal > 0 || d1 !== digest || d2 !== digest) {
    throw new Error(`proof failed: ${differences} differences, ${internal} internal errors; nothing written`);
  }
  const hashes: Record<string, string> = {};
  for (const rel of PORT_FILES) hashes[rel] = lfSha256(rel);
  writeJson('proof.json', { commit: pin.commit, countPerPass: EFFECTIVE_COUNT, digest, files: hashes });
  console.log(`proof: ${EFFECTIVE_COUNT} vectors per pass, zero differences, digest ${digest}`);
}

// ---------------------------------------------------------------- examples

const VECTOR = /CVSS:4\.0(?:\/[A-Za-z]+:[A-Za-z]+)+/;
const SCORE_ONLY = /^\s*(\d{1,2}\.\d)\s*$/;
const SCORE_PREFIX = /^\s*(\d{1,2}\.\d)\s+$/;

const cellText = (html: string): string =>
  html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** Reorders a displayed vector into specification order; returns undefined when it is not valid. */
function reorder(vector: string): string | undefined {
  const values = new Map(vector.split('/').slice(1).map((p) => p.split(':') as [string, string]));
  const ordered = [...CVSS4_METRICS.keys()].filter((name) => values.has(name)).map((name) => [name, values.get(name) ?? ''] as const);
  return ordered.length === values.size ? toVector(ordered) : undefined;
}

function examplesMode(pagePath: string): void {
  const bytes = fs.readFileSync(pagePath);
  const html = bytes.toString('utf8');
  const pairs: [string, number][] = [];
  let unpaired = 0;
  for (const table of html.match(/<table[\s\S]*?<\/table>/g) ?? []) {
    const rows = (table.match(/<tr[\s\S]*?<\/tr>/g) ?? []).map((row) =>
      (row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) ?? []).map(cellText)
    );
    rows.forEach((cells, r) => {
      cells.forEach((text, c) => {
        const match = VECTOR.exec(text);
        if (!match) return;
        let score: number | undefined;
        const prefix = SCORE_PREFIX.exec(text.slice(0, match.index));
        if (prefix) score = Number(prefix[1]);
        for (let up = r - 1; score === undefined && up >= 0; up--) {
          const above = SCORE_ONLY.exec(rows[up][c] ?? '');
          if (above) score = Number(above[1]);
        }
        const vector = reorder(match[0]);
        if (score === undefined || vector === undefined) unpaired++;
        else pairs.push([vector, score]);
      });
    });
  }
  const displayed = (cellText(html).match(new RegExp(VECTOR.source, 'g')) ?? []).length;
  writeJson('examples.json', {
    url: 'https://www.first.org/cvss/v4.0/examples',
    pageSha256: sha256(bytes),
    date: new Date().toISOString().slice(0, 10),
    count: pairs.length,
    unpaired,
    displayedVectors: displayed,
    pairs,
  });
  console.log(`examples: ${pairs.length} pairs, ${unpaired} without a score, ${displayed} vectors displayed on the page`);
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  const [input, mode] = process.argv.slice(2);
  if (!input || !['fixtures', 'proof', 'examples'].includes(mode ?? '')) {
    throw new Error('usage: generate.ts <reference-dir|saved-page> fixtures|proof|examples');
  }
  if (mode === 'examples') return examplesMode(input);
  const pin = readPin();
  const files = readReferenceFiles(input);
  const reference = loadReference(files, pin);
  if (mode === 'fixtures') return fixturesMode(reference, pin);
  return proofMode(files, pin, reference);
}

if (isMainThread) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
} else {
  proofWorker();
}
