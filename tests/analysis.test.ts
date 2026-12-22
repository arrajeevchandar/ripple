import { describe, expect, it } from 'vitest';
import { cycleThrough } from '../client/lib';
import { analyze } from '../server/analysis';
import { parseGraph } from '../server/parse';
import { storefront } from '../server/demo';

function snap(sha: string, files: Record<string, string>) {
  return { sha, files: Object.entries(files).map(([path, text]) => ({ path, text })) };
}
describe('contract detection', () => {
  const base = snap('main', storefront('userId'));
  const broken = snap('broken', storefront('customerId'));
  it('tracks a response change through hooks to screens and distinguishes test utilities', () => {
    const a = analyze(base, broken);
    expect(a.changed).toEqual(['api/users.js']);
    expect(a.findings).toMatchObject([
      { name: 'userId', replacement: 'customerId', kind: 'response' },
    ]);
    expect(a.impacts.find((i) => i.path === 'views/Checkout.jsx')).toMatchObject({
      depth: 2,
      origin: 'api/users.js',
    });
    expect(a.impacts.filter((i) => i.evidence === 'userId')).toHaveLength(3);
    expect(a.graph.modules.filter((m) => m.test)).toHaveLength(3);
    expect(a.graph.modules.find((m) => m.path === 'tests/request.js')).toMatchObject({
      helper: true,
      test: false,
    });
    expect(a.versions.oldOld).toHaveLength(0);
    expect(a.versions.newNew).toHaveLength(3);
  });
  it('distinguishes successful endpoint migration from incompatible mixed releases', () => {
    const a = analyze(base, snap('fixed', storefront('customerId', 'customerId')));
    expect(a.versions.oldNew).toHaveLength(3);
    expect(a.versions.newOld).toHaveLength(3);
    expect(a.versions.newNew).toHaveLength(0);
  });
  it('simulates only the target without changing source', () => {
    const sim = { path: 'api/users.js', kind: 'route' as const, name: 'GET /api/users/me' };
    expect(analyze(base, broken, sim).versions.newNew).toHaveLength(3);
    expect(analyze(base, base, { ...sim, kind: 'file' }).versions.newNew.length).toBeGreaterThan(0);
    expect(analyze(base, base).changed).toEqual([]);
    expect(() => analyze(base, base, { ...sim, rename: 'bogus' })).toThrow('HTTP method');
    expect(() => analyze(base, base, { ...sim, name: 'missing' })).toThrow('symbol');
  });
  it('keeps the caller when a route or its module disappears', () => {
    const caller = "fetch('/api/orders/12?full=yes')";
    const left = snap('left', {
      'ui.ts': caller,
      'routes.ts': "router.get('/api/orders/:id', handler)",
    });
    for (const right of [
      snap('a', { 'ui.ts': caller }),
      snap('b', { 'ui.ts': caller, 'routes.ts': "router.get('/new',handler)" }),
    ]) {
      const result = analyze(left, right);
      expect(result.versions.newNew[0].from).toEqual('ui.ts');
      expect(result.impacts.map((i) => i.path)).toContain('ui.ts');
    }
  });
  it('supports nested relative imports, re-exports, require and cyclic graphs', () => {
    const files = {
      'lib/index.ts': "export {x} from '../x.js'",
      'x.ts': "import './lib'; export const x=1",
      'test.cjs': "const {x}=require('./lib')",
    };
    const initial = snap('a', files);
    expect(cycleThrough(analyze(initial, initial), 'x.ts')).toEqual([
      'x.ts',
      'lib/index.ts',
      'x.ts',
    ]);
    const result = analyze(snap('a', files), snap('b', { ...files, 'x.ts': 'export const y=3' }));
    expect(result.impacts.map((i) => i.path)).toEqual(['x.ts', 'lib/index.ts', 'test.cjs']);
    expect(result.versions.newNew[0].names).toContain('x');
  });
  it('reports signature, schema and environment changes', () => {
    const a = analyze(
      snap('a', {
        'db.ts': 'export function load(id: string){}; new Schema({name:String}); process.env.PORT',
      }),
      snap('b', { 'db.ts': 'export function load(){}; new Schema({});' }),
    );
    expect(a.findings.map((f) => f.kind)).toEqual(['export', 'schema', 'env']);
  });
  it('retains parse errors and unresolved links as warnings', () => {
    const g = parseGraph(
      snap('a', {
        'bad.jsx': 'const =',
        'tests/foo.js': "import './missing'; test('sample',()=>{})",
      }),
    );
    expect(g.warnings).toHaveLength(2);
    expect(g.modules[1].test).toBe(true);
  });
  it('skips bundled assets while retaining unresolved source warnings', () => {
    const g = parseGraph(
      snap('assets', {
        'App.tsx': "import './style.css'; import icon from './logo.svg?url'; import './missing.js'",
      }),
    );
    expect(g.warnings).toEqual(['App.tsx:1 · Unresolved ./missing.js']);
  });
});
