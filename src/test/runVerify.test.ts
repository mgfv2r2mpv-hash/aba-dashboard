import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Pins scripts/run-verify.mjs, the gate CI puts around the hand-written verify scripts.
// Every case runs the real runner against a throwaway folder, because what matters is
// the exit code and the log a person reads, not the runner's internals.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RUNNER = join(ROOT, 'scripts', 'run-verify.mjs');
const TIMEOUT_MS = 60_000;

const GREEN = "console.log('ALL PASS: 3 passed, 0 failed'); process.exit(0);\n";
const red = (message: string) => `console.log('${message}'); process.exit(1);\n`;

let folder: string;

beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'run-verify-')); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

function write(files: Record<string, string>): void {
  for (const [name, body] of Object.entries(files)) writeFileSync(join(folder, name), body);
}

function run(): { code: number | null; output: string } {
  const result = spawnSync(process.execPath, [RUNNER, folder], { cwd: ROOT, encoding: 'utf8' });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('the verify runner', () => {
  it('names every script and the total, and passes when all are green', () => {
    write({
      'verify-b.ts': GREEN, 'verify-a.ts': GREEN, 'verify-skip.json': '{}',
      'verify-ios.cjs': red('not a .ts script'), 'helper.ts': red('not a verify script'),
    });
    const { code, output } = run();
    expect(output).toMatch(/PASS\s+verify-a\.ts[\s\S]*PASS\s+verify-b\.ts/);
    expect(output).toContain('2 scripts: 2 passed, 0 failed, 0 skipped');
    expect(output).not.toContain('verify-ios');
    expect(output).not.toContain('helper');
    expect(code).toBe(0);
  }, TIMEOUT_MS);

  it('runs every script before failing, and shows the output of each red one', () => {
    write({
      'verify-a.ts': red('first broken rule'), 'verify-b.ts': GREEN,
      'verify-c.ts': red('second broken rule'), 'verify-skip.json': '{}',
    });
    const { code, output } = run();
    expect(output).toMatch(/FAIL\s+verify-a\.ts/);
    expect(output).toContain('first broken rule');
    expect(output).toMatch(/PASS\s+verify-b\.ts/);
    expect(output).toMatch(/FAIL\s+verify-c\.ts/);
    expect(output).toContain('second broken rule');
    expect(output).toContain('3 scripts: 1 passed, 2 failed, 0 skipped');
    expect(code).toBe(1);
  }, TIMEOUT_MS);

  it('counts a script that crashes on load as failed', () => {
    write({ 'verify-a.ts': "import './gone';\n", 'verify-skip.json': '{}' });
    const { code, output } = run();
    expect(output).toMatch(/FAIL\s+verify-a\.ts/);
    expect(code).toBe(1);
  }, TIMEOUT_MS);

  it.each([
    ['stops early and prints no summary', "console.log('started'); process.exit(0);\n"],
    ['waits on a promise that never settles', "new Promise(() => {}).then(() => console.log('3 passed, 0 failed'));\n"],
    ['checked nothing', "console.log('0 passed, 0 failed');\n"],
    ['reports a failure', "console.log('10 passed, 1 failed');\n"],
  ])('fails a script that exits 0 but %s', (_case, body) => {
    write({ 'verify-a.ts': body, 'verify-skip.json': '{}' });
    const { code, output } = run();
    expect(output).toMatch(/FAIL\s+verify-a\.ts \(no summary line/);
    expect(output).not.toContain('(exit 0)');
    expect(code).toBe(1);
  }, TIMEOUT_MS);

  it('fails a script that is killed, even after a clean summary', () => {
    write({
      'verify-a.ts': "console.log('3 passed, 0 failed');\nprocess.kill(process.pid, 'SIGKILL');\nsetInterval(() => {}, 1000);\n",
      'verify-skip.json': '{}',
    });
    const { code, output } = run();
    expect(output).toMatch(/FAIL\s+verify-a\.ts/);
    expect(code).toBe(1);
  }, TIMEOUT_MS);

  it('fails when every script is skipped, because nothing was checked', () => {
    write({ 'verify-a.ts': GREEN, 'verify-skip.json': '{"verify-a.ts": "DEV-999"}' });
    const { code, output } = run();
    expect(output).toMatch(/SKIPPED\s+verify-a\.ts/);
    expect(output).toContain('nothing ran');
    expect(code).toBe(1);
  }, TIMEOUT_MS);

  it('fails when it finds no scripts', () => {
    write({ 'verify-skip.json': '{}' });
    const { code, output } = run();
    expect(output).toContain('no verify scripts found');
    expect(code).toBe(1);
  }, TIMEOUT_MS);

  it('leaves out a skipped script and prints its card', () => {
    write({
      'verify-a.ts': red('known product bug'), 'verify-b.ts': GREEN,
      'verify-skip.json': '{"verify-a.ts": "DEV-999"}',
    });
    const { code, output } = run();
    expect(output).toMatch(/SKIPPED\s+verify-a\.ts\s+\(DEV-999\)/);
    expect(output).not.toContain('known product bug');
    expect(output).toContain('2 scripts: 1 passed, 0 failed, 1 skipped');
    expect(code).toBe(0);
  }, TIMEOUT_MS);

  it.each([
    ['names a script that does not exist', '{"verify-gone.ts": "DEV-999"}', 'verify-gone.ts'],
    ['has an empty card id', '{"verify-a.ts": ""}', 'card id'],
    ['has words in place of a card id', '{"verify-a.ts": "later"}', 'card id'],
    ['has something other than a card id', '{"verify-a.ts": true}', 'card id'],
    ['is not valid JSON', '{', 'verify-skip.json'],
    ['is not an object', '[]', 'verify-skip.json'],
  ])('fails when the skip file %s', (_case, skip, message) => {
    write({ 'verify-a.ts': GREEN, 'verify-skip.json': skip });
    const { code, output } = run();
    expect(output).toContain(message);
    expect(output).not.toMatch(/PASS/);
    expect(code).toBe(1);
  }, TIMEOUT_MS);
});

describe('the Test Suite workflow', () => {
  const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8');
  const jobText = (name: string): string =>
    workflow.split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/).find((block) => block.trimStart().startsWith(`${name}:`)) ?? '';

  it('runs the verify scripts in a job of their own, in the timezone they were written in', () => {
    expect(jobText('verify-scripts')).toContain('run: npm run verify');
    expect(jobText('verify-scripts')).toContain('TZ: America/New_York');
    expect(jobText('verify-scripts')).toContain('timeout-minutes: 10');
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts.verify).toBe('node scripts/run-verify.mjs');
  });

  it('fails the summary on any verify result other than success', () => {
    const summary = jobText('test-summary');
    expect(summary).toMatch(/needs: \[.*\bverify-scripts\b.*\]/);
    expect(summary).toContain('[ "${{ needs.verify-scripts.result }}" != "success" ]');
  });

  it('skips only scripts that exist, each with a card', () => {
    const names = readdirSync(join(ROOT, 'scripts')).filter((name) => /^verify-.*\.ts$/.test(name));
    const skip = JSON.parse(readFileSync(join(ROOT, 'scripts', 'verify-skip.json'), 'utf8'));
    for (const [name, card] of Object.entries(skip)) {
      expect(names).toContain(name);
      expect(card).toMatch(/^DEV-\d+$/);
    }
  });
});
