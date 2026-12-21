import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { storefront, materialize } from './demo';
import { analyze } from './analysis';

const baseline = storefront('userId');
const snapshot = (sha: string, files: Record<string, string>) => ({
  sha,
  files: Object.entries(files)
    .filter(([p]) => !p.endsWith('.json'))
    .map(([path, text]) => ({ path, text })),
});
const broken = storefront('customerId');
const report = analyze(snapshot('base', baseline), snapshot('broken', broken));
const tests = report.impacts.filter((i) => i.path.endsWith('.test.js')).map((i) => i.path);
if (tests.length !== 3) throw Error('Expected three affected suites');
const dir = await mkdtemp(join(tmpdir(), 'ripple-demo-'));
try {
  for (const [version, files] of Object.entries({
    main: baseline,
    breaking: broken,
    migrated: storefront('customerId', 'customerId'),
  })) {
    await materialize(dir, files);
    for (const test of tests) {
      const result = spawnSync(process.execPath, ['--test', test], { cwd: dir, encoding: 'utf8' });
      const expected =
        version === 'breaking'
          ? result.status === 1 && result.stdout.includes('ERR_ASSERTION')
          : result.status === 0;
      console.log(
        version,
        test,
        result.status === 0 ? 'passed' : 'failed',
        expected ? 'as expected' : 'unexpected result',
      );
      if (!expected) throw Error(result.stdout + result.stderr);
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
