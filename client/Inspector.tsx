import { useEffect, useState } from 'react';
import { diffLines } from 'diff';
import {
  ArrowUpRight,
  ChevronRight,
  CodeXml,
  ScanEye,
  ChevronDown,
  CornerDownRight,
  ArrowRight,
  TriangleAlert,
} from 'lucide-react';
import {
  api,
  fileKind,
  status,
  cycleThrough,
  getFile,
  statusLabels,
  linksFor,
  type ViewProps,
} from './lib';
import { label, type Analysis } from '../shared/model';

export function useCode(project: string, a: Analysis, path: string) {
  const [value, set] = useState<{ before: string; after: string; error?: string }>();
  useEffect(() => {
    let live = true;
    set(undefined);
    const get = (sha: string) =>
      api<{ text: string }>(`projects/${project}/source?${new URLSearchParams({ sha, path })}`);
    const original = get(a.base);
    Promise.all([original, a.base === a.head ? original : get(a.head)])
      .then(([b, h]) => {
        if (live) set({ before: b.text, after: h.text });
      })
      .catch((e) => {
        if (live) set({ before: '', after: '', error: e.message });
      });
    return () => {
      live = false;
    };
  }, [a, path, project]);
  return value;
}
export function Inspector({
  a,
  selected,
  select,
  source,
  project,
  simulate,
}: ViewProps & { project: string; simulate: () => void }) {
  const file = getFile(a, selected);
  const code = useCode(project, a, selected);
  if (!file) return null;
  const [Icon, kind] = fileKind(file);
  const state = status(a, selected);
  const cycle = cycleThrough(a, selected);
  const trace = a.impacts.find((i) => i.path === selected);
  const links = linksFor(a);
  const used = links.filter((l) => l.to === selected);
  const imports = links.filter((l) => l.from === selected);
  const findings = a.findings.filter((f) => f.path === selected);
  const change =
    code && state === 'changed' && !a.simulation
      ? diffLines(code.before, code.after, { timeout: 150 })
      : [];
  const lines = (change || [])
    .filter((c) => c.added || c.removed)
    .flatMap((c) =>
      c.value
        .trimEnd()
        .split('\n')
        .map((text) => ({ added: c.added, text: text.trim() })),
    );
  return (
    <aside className="inspector">
      <div className="panel-title">
        <strong>Inspector</strong>
        <button title="Open source" onClick={() => source(selected)}>
          <CodeXml />
        </button>
      </div>
      <div className="inspect-body">
        <section>
          <div className={'identity ' + state}>
            <div className="file-icon">
              <Icon />
            </div>
            <div>
              <h3>{label(selected)}</h3>
              <small>{kind}</small>
            </div>
          </div>
          <div className="path">{selected}</div>
          <div className="between">
            <span>Impact</span>
            <b className={'badge ' + state}>
              <i />
              {statusLabels[state]}
            </b>
          </div>
          {cycle && <p className="issue">Circular dependency · {cycle.map(label).join(' → ')}</p>}
          {file.error && <div className="error">{file.error}</div>}
          {trace?.via && (
            <button className="trace" onClick={() => source(selected, trace.via?.line)}>
              <CornerDownRight />{' '}
              {trace.evidence ? 'References ' + trace.evidence : 'Uses ' + label(trace.via.to)} · L
              {trace.via.line}
              <ArrowUpRight />
            </button>
          )}
        </section>
        {state === 'changed' && (
          <section>
            <div className="between">
              <strong>{a.simulation ? 'Simulation' : 'Change summary'}</strong>
              {findings.length > 0 && (
                <span className="warning">
                  <TriangleAlert size={14} />
                  Review
                </span>
              )}
            </div>
            {findings.slice(0, 3).map((f, i) => (
              <div className="finding" key={i}>
                {f.kind} · {f.detail}
              </div>
            ))}
            {a.simulation ? (
              <p>
                {a.simulation.rename ? 'Rename' : 'Remove'} <code>{a.simulation.name}</code>{' '}
                {a.simulation.rename && '→ ' + a.simulation.rename}
              </p>
            ) : (
              <>
                {lines.length > 0 && (
                  <div className="mini-diff">
                    {lines.slice(0, 5).map(({ added, text }, i) => (
                      <div key={i} className={added ? 'plus' : 'minus'}>
                        {added ? '+' : '−'} {text}
                      </div>
                    ))}
                  </div>
                )}
                <button className="link" onClick={() => source(selected)}>
                  View full diff <ArrowUpRight size={15} />
                </button>
              </>
            )}
            {code?.error && <p>{code.error}</p>}
          </section>
        )}
        {(
          [
            ['Used by', used],
            ['Dependencies', imports],
          ] as const
        ).map(([title, list]) => (
          <details key={title} open={list.length > 0}>
            <summary>
              {title} <span className="pill">{list.length}</span>
              <ChevronDown />
            </summary>
            {list.map((l) => {
              const path = l.from === selected ? l.to : l.from;
              const [Glyph] = fileKind(getFile(a, path));
              return (
                <button
                  className={'related ' + status(a, path)}
                  key={path}
                  onClick={() => select(path)}
                  title={path}
                >
                  <Glyph />
                  {label(path)}
                  <i />
                  <ChevronRight />
                </button>
              );
            })}
            {!list.length && <small>No linked files</small>}
          </details>
        ))}
        <details>
          <summary>
            Symbols <span className="pill">{file.symbols.length}</span>
            <ChevronDown />
          </summary>
          {file.symbols.map((s, i) => (
            <button key={i} className="related" onClick={() => source(selected, s.line)}>
              <ScanEye />
              {s.name} <small>L{s.line}</small>
            </button>
          ))}
        </details>
      </div>
      <footer>
        <button className="btn wide" onClick={simulate} disabled={a.removed.includes(selected)}>
          Simulate on this file <ArrowRight />
        </button>
      </footer>
    </aside>
  );
}
