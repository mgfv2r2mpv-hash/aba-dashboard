#!/usr/bin/env node
// Runs every scripts/verify-*.ts and fails if any of them fails. CI runs it as the
// "Verify Scripts" job; run it by hand with `npm run verify`.
//
// Every script runs even after one goes red, so one log shows the whole picture.
//
// A pass needs exit 0 AND a summary line such as "12 passed, 0 failed". Exit 0 alone is
// not proof: Node also exits 0 when a script stops early on a promise that never settles.
//
// verify-skip.json names scripts that are red because the PRODUCT is wrong, each with
// the card that tracks the bug: { "verify-example.ts": "DEV-123" }. Without it a known
// bug would hold the suite red on dev and email an incident on every push. A script
// that merely fell behind the code gets fixed, not skipped.
//
// Pass a folder to run the scripts in it instead of this one (the tests do).

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(SCRIPTS_DIR);
const SKIP_FILE = 'verify-skip.json';
const VERIFY_SCRIPT = /^verify-.*\.ts$/;
const CARD_ID = /^DEV-\d+$/;
const CLEAN_SUMMARY = /\b[1-9]\d* passed, 0 failed\b/;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

function findScripts(dir) {
  const names = readdirSync(dir).filter((name) => VERIFY_SCRIPT.test(name)).sort();
  if (names.length === 0) throw new Error(`no verify scripts found in ${dir}`);
  return names;
}

function readSkips(dir, names) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(join(dir, SKIP_FILE), 'utf8'));
  } catch (error) {
    throw new Error(`could not read ${SKIP_FILE}: ${error.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${SKIP_FILE} must be an object of script name to card id`);
  }
  const skips = new Map(Object.entries(parsed));
  for (const [name, card] of skips) {
    if (!names.includes(name)) throw new Error(`${SKIP_FILE} names ${name}, which does not exist`);
    if (typeof card !== 'string' || !CARD_ID.test(card)) {
      throw new Error(`${SKIP_FILE} needs a card id like DEV-123 for ${name}`);
    }
  }
  return skips;
}

function runScript(path) {
  // --no-install: tsx comes from this repo's lockfile or not at all.
  const result = spawnSync('npx', ['--no-install', 'tsx', path], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES,
  });
  const problem = problemWith(result);
  return { passed: problem === null, problem, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

function problemWith(result) {
  if (result.error) return result.error.message;
  if (result.signal) return `killed by ${result.signal}`;
  if (result.status !== 0) return `exit ${result.status}`;
  return CLEAN_SUMMARY.test(result.stdout) ? null : 'no summary line with checks passed and 0 failed';
}

function main() {
  const dir = resolve(process.argv[2] ?? SCRIPTS_DIR);
  const names = findScripts(dir);
  const skips = readSkips(dir, names);
  let passed = 0;
  let failed = 0;

  for (const name of names) {
    if (skips.has(name)) {
      console.log(`SKIPPED  ${name} (${skips.get(name)})`);
      continue;
    }
    const result = runScript(join(dir, name));
    if (result.passed) {
      passed += 1;
      console.log(`PASS     ${name}`);
    } else {
      failed += 1;
      console.log(`FAIL     ${name} (${result.problem})\n${result.output.trimEnd()}\n`);
    }
  }

  console.log(`\n${names.length} scripts: ${passed} passed, ${failed} failed, ${skips.size} skipped`);
  if (passed + failed === 0) throw new Error('nothing ran, every script is skipped');
  return failed === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`run-verify: ${error.message}`);
  process.exitCode = 1;
}
