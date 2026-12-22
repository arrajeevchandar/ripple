import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { storefront, materialize } from './demo';
import { analyze } from './analysis';
import type { Analysis } from '../shared/model';

const snapshot = (sha: string, files: Record<string, string>) => ({
  sha,
  files: Object.entries(files)
    .filter(([p]) => !p.endsWith('.json'))
    .map(([path, text]) => ({ path, text })),
});
const baseline = snapshot('base', storefront('userId'));
const breaking = snapshot('breaking', storefront('customerId'));
const target = snapshot('target', storefront('customerId', 'customerId'));
const bridge = snapshot('bridge', storefront(['userId', 'customerId']));
const initial = analyze(baseline, breaking);
const report = analyze(baseline, target);
const bridged = analyze(bridge, target);
const selectedTests = (analysis: Analysis) =>
  analysis.impacts
    .filter((i) => i.path.endsWith('.test.js'))
    .map((i) => i.path)
    .sort();
// The single-file break must be enough to select all three suites by itself.
assert.deepEqual(initial.changed, ['api/users.js']);
// Each suite also imports a shared request helper. Require direct HTTP evidence
// so an accidental loss of all three fetch links cannot pass through that helper.
assert.deepEqual(
  initial.impacts
    .filter((impact) => impact.depth === 1 && impact.evidence === 'userId')
    .map((impact) => impact.path)
    .sort(),
  ['hooks/useCheckout.js', 'hooks/useOrders.js', 'hooks/useProfile.js'],
);
const tests = selectedTests(initial);
assert.deepEqual(tests, [
  'tests/checkout.test.js',
  'tests/orders.test.js',
  'tests/profile.test.js',
]);
assert.deepEqual(selectedTests(report), tests);

// Build every pairing from generated fixtures. Never run code from a user repository.
const { oldOld, oldNew, newOld, newNew } = report.versions;
const cases = [
  ['old', 'old', storefront('userId'), oldOld, 0],
  ['old', 'new', storefront('customerId'), oldNew, 3],
  ['new', 'old', storefront('userId', 'customerId'), newOld, 3],
  ['new', 'new', storefront('customerId', 'customerId'), newNew, 0],
  ['old', 'both', storefront(['userId', 'customerId']), bridged.versions.oldOld, 0],
  ['new', 'both', storefront(['userId', 'customerId'], 'customerId'), bridged.versions.newOld, 0],
] as const;

const dir = await mkdtemp(join(tmpdir(), 'ripple-demo-'));
try {
  console.log('Storefront  |  old = userId  |  new = customerId  |  both = temporary bridge');
  console.log('Client   API      Conflicts   Failed suites');
  for (const [client, provider, files, conflicts, expected] of cases) {
    const label = client.padEnd(9) + provider.padEnd(9);
    if (provider === 'old' && client === 'new')
      assert.ok(conflicts.every((link) => link.names.includes('customerId')));
    if (provider === 'new' && client === 'old')
      assert.ok(conflicts.every((link) => link.names.includes('userId')));
    assert.equal(conflicts.length, expected, label + 'unexpected prediction');
    await materialize(dir, files);
    let failures = 0;
    for (const test of tests) {
      const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', test], {
        cwd: dir,
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
      });
      if (result.error) throw result.error;
      if (result.status === 0 && result.stdout.includes('# pass 1')) continue;
      if (
        result.status !== 1 ||
        !result.stdout.includes('ERR_ASSERTION') ||
        !result.stdout.includes('undefined') ||
        !result.stdout.includes('42')
      )
        throw Error(label + test + '\n' + result.stdout + result.stderr);
      failures++;
    }
    assert.equal(failures, expected, label + 'unexpected runtime result');
    console.log(label + String(conflicts.length).padEnd(12) + failures + '/' + tests.length);
  }
  console.log(
    '\nAll 18 outcomes matched. Both client versions work while the API returns both fields.',
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
