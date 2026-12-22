import { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronRight,
  GitCommitHorizontal,
  TriangleAlert,
  TestTubeDiagonal,
  Trash2,
  FileText,
  Download,
  GitCompareArrows,
} from 'lucide-react';
import { type Project, type Analysis, short, type Report } from '../shared/model';
import { getFile, fileKind, risk, impactedTests, linksFor, type ViewProps } from './lib';

export function Changes({ a, source, select }: ViewProps) {
  return (
    <div className="sheet">
      <h3>
        Changed sources <span className="pill">{a.changed.length}</span>
      </h3>
      <p>
        JavaScript, TypeScript, HTML and CSS files. Suggested renames are inferred from symbols
        added and removed in the same file.
      </p>
      {!a.changed.length && (
        <p>
          These revisions have identical supported sources. Pick a different revision or simulate a
          change.
        </p>
      )}
      {a.changed.map((path) => {
        const [Icon] = fileKind(getFile(a, path));
        const issues = a.findings.filter((f) => f.path === path);
        return (
          <div className="row" key={path}>
            <Icon />
            <div className="grow">
              <button className="path-link" onClick={() => select(path)}>
                {path}
              </button>
              <small>
                {a.added.includes(path)
                  ? 'Added'
                  : a.removed.includes(path)
                    ? 'Deleted'
                    : a.simulation
                      ? 'Simulated'
                      : 'Modified'}
              </small>
              {issues.map((f, i) => (
                <p className="issue" key={i}>
                  {f.kind} · {f.name}
                  {f.replacement ? ' → ' + f.replacement : ''} · {f.detail} · L{f.line}
                </p>
              ))}
            </div>
            <button className="btn" onClick={() => source(path)}>
              {a.simulation ? 'Source' : 'Diff'}
              <ChevronRight />
            </button>
          </div>
        );
      })}
    </div>
  );
}
function testPaths(a: Analysis) {
  const covered = new Set<string>();
  const forward = new Map<string, string[]>();
  for (const e of linksFor(a)) forward.set(e.from, [...(forward.get(e.from) || []), e.to]);
  const queue = a.graph.modules
    .filter((m) => m.test && !a.removed.includes(m.path))
    .map((m) => m.path);
  for (const p of queue)
    if (!covered.has(p)) {
      covered.add(p);
      queue.push(...(forward.get(p) || []));
    }
  return a.changed.filter((p) => !covered.has(p) && !getFile(a, p).test);
}
export function Tests({ a, source, select }: ViewProps) {
  const tests = impactedTests(a),
    gaps = testPaths(a);
  return (
    <>
      <div className="sheet">
        <h3>
          Suggested regression tests <span className="pill">{tests.length}</span>
        </h3>
        <p>
          These tests are connected to changed modules in the dependency graph. Run them in your own
          test runner to verify behavior.
        </p>
        {tests.map((t) => {
          const i = a.impacts.find((item) => item.path === t.path)!;
          return (
            <div key={t.path} className="row">
              <TestTubeDiagonal />
              <div className="grow">
                <button className="path-link" onClick={() => select(t.path)}>
                  {t.path}
                </button>
                <small>
                  {a.removed.includes(t.path)
                    ? 'Removed test'
                    : i.depth
                      ? 'Linked to ' + i.origin + ' · ' + i.depth + ' hop(s)'
                      : 'Test changed'}
                </small>
              </div>
              <button className="btn" onClick={() => source(t.path)}>
                Source <ChevronRight />
              </button>
            </div>
          );
        })}
        {!tests.length && <p>No linked test files detected.</p>}
      </div>
      <div className="sheet">
        <h3>Changes without a detected test path</h3>
        <p>
          Based on static imports and routes across both revisions. A link alone cannot establish
          assertion coverage.
        </p>
        {gaps.length ? (
          gaps.map((p) => (
            <button key={p} className="row path-link" onClick={() => select(p)}>
              {p}
              <ChevronRight />
            </button>
          ))
        ) : (
          <p>No gaps found by this check.</p>
        )}
      </div>
    </>
  );
}
export function Release({ a, source }: ViewProps) {
  const { oldOld, oldNew, newOld, newNew } = a.versions;
  const advice = newNew.length
    ? 'Resolve the target conflicts before release.'
    : oldNew.length && newOld.length
      ? 'Bridge both contracts. Publish both names, migrate callers, then retire the old name.'
      : oldNew.length
        ? 'Migrate consumers first.'
        : newOld.length
          ? 'Deploy providers first.'
          : 'Either order passes the modeled checks.';
  return (
    <>
      <div className="sheet">
        <h3>Version compatibility</h3>
        <p>
          Each cell checks one revision’s callers against another revision’s providers. Checks cover
          file presence, named imports, supported routes and inferred JSON fields.
        </p>
        <div className="matrix">
          {[oldOld, oldNew, newOld, newNew].map((list, i) => (
            <div key={i} className={'version ' + (list.length ? 'risk' : 'ok')}>
              <strong>
                {i < 2 ? 'Base' : 'Target'} consumers <ArrowRight /> {i % 2 ? 'Target' : 'Base'}{' '}
                providers
              </strong>
              <b>
                {list.length ? <TriangleAlert /> : <Check />}
                {list.length ? list.length + ' potential conflicts' : 'No detected conflicts'}
              </b>
              {list.map((l, j) => (
                <button key={j} onClick={() => source(l.from, i < 2 ? undefined : l.line)}>
                  {l.from} · L{l.line} → {l.to} · missing {l.names.join(', ')}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="sheet">
        <h3>
          {risk(a).title} ·{' '}
          {a.graph.warnings.length ? 'Review unresolved links before release.' : advice}
        </h3>
        <p>{risk(a).reason}</p>
        <p>
          Static prediction only. Review the diff and verify the mixed versions in staging. Dynamic
          calls, runtime values and database migrations require separate checks.
        </p>
      </div>
    </>
  );
}
export function History({
  project,
  a,
  run,
}: {
  project: Project;
  a: Analysis;
  run: (base: string, head: string) => void;
}) {
  return (
    <div className="sheet">
      <h3>Architecture history</h3>
      <p>Open any commit to explore its graph or compare it with the current target.</p>
      {project.commits.map((commit) => (
        <div className="row" key={commit.sha}>
          <GitCommitHorizontal />
          <div className="grow">
            <strong>{commit.message}</strong>
            <small>
              {short(commit.sha)} · {new Date(commit.date).toLocaleString()}
            </small>
          </div>
          <button className="btn" title="Use as base" onClick={() => run(commit.sha, a.head)}>
            <GitCompareArrows />
            Compare
          </button>
          <button className="btn" onClick={() => run(commit.sha, commit.sha)}>
            Explore
          </button>
        </div>
      ))}
    </div>
  );
}
export function Reports({
  items,
  open,
  remove,
  save,
}: {
  items: Report[];
  open: (id: string) => void;
  remove: (id: string) => void;
  save: () => void;
}) {
  const [confirm, set] = useState('');
  return (
    <div className="sheet">
      <h3>Saved analyses</h3>
      {!items.length && (
        <>
          <p>Keep a snapshot of this comparison and its findings in MongoDB.</p>
          <button className="btn" onClick={save}>
            Save current report
          </button>
        </>
      )}
      {items.map((item) => (
        <div className="row" key={item.id}>
          <FileText />
          <div className="grow">
            <button className="path-link" onClick={() => open(item.id)}>
              {item.title}
            </button>
            <small>{new Date(item.date).toLocaleString()}</small>
          </div>
          {confirm === item.id ? (
            <>
              <button className="btn" onClick={() => set('')}>
                Cancel
              </button>
              <button className="btn danger" onClick={() => remove(item.id)}>
                Confirm delete
              </button>
            </>
          ) : (
            <button title="Delete report" className="icon" onClick={() => set(item.id)}>
              <Trash2 />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
export function Export({ a }: { a: Analysis }) {
  function download() {
    const file = URL.createObjectURL(
      new Blob([JSON.stringify(a, null, 2)], { type: 'application/json' }),
    );
    const anchor = document.createElement('a');
    anchor.href = file;
    anchor.download = 'ripple-' + short(a.head) + '.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(file), 5000);
  }
  return (
    <button type="button" className="btn" onClick={download}>
      <Download />
      Export JSON
    </button>
  );
}
