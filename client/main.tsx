import React, { lazy, Suspense, useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import {
  Workflow,
  FlaskConical,
  GitBranch,
  FileDiff,
  History as HistoryIcon,
  BookOpen,
  FolderGit2,
  ChevronDown,
  PanelLeft,
  ArrowRight,
  Plus,
  Sun,
  Moon,
  X,
  Bookmark,
  ChevronRight,
  ArrowLeftRight,
  GitCompareArrows,
  RefreshCw,
  Check,
  TestTubeDiagonal,
  FileText,
  TriangleAlert,
  Network,
  Rocket,
  Box,
  LoaderCircle,
  CircleHelp,
} from 'lucide-react';
import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './style.css';
import { short, type Project, type Simulation, type Analysis, type Report } from '../shared/model';
import { api, navigation, impactedTests, risk, type Page } from './lib';
import Graph from './Graph';
import { Inspector } from './Inspector';
import { Changes, History, Tests, Release, Reports, Export } from './Views';
const Source = lazy(() => import('./Source'));
const socket = io({ transports: ['websocket'] });
const icons = [Workflow, FileDiff, TestTubeDiagonal, Rocket, HistoryIcon, FileText];
const graph = 'Impact graph';
type Dialog =
  | 'Add repository'
  | 'Compare revisions'
  | 'Simulate change'
  | 'Save report'
  | 'Guide'
  | 'Analysis notes'
  | 'Source';
type Listing = Pick<Project, 'id' | 'name' | 'sample' | 'location'>;
function Modal({
  title,
  wide,
  close,
  children,
}: {
  title: string;
  wide?: boolean;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className={wide ? 'wide-modal' : ''}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-content">
        <div className="between">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function Compare({
  project,
  start,
  end,
  run,
}: {
  project: Project;
  start: string;
  end: string;
  run: (base: string, head: string) => void;
}) {
  const [base, setBase] = useState(start),
    [head, setHead] = useState(end);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(base, head);
      }}
    >
      <p>Choose a branch, commit SHA or HEAD. For a GitHub import, enter a pull request as #42.</p>
      <datalist id="refs">
        {project.refs.map((ref) => (
          <option key={ref}>{ref}</option>
        ))}
        {project.commits.map((c) => (
          <option key={c.sha} value={c.sha}>
            {c.message}
          </option>
        ))}
      </datalist>
      <label>
        Base revision
        <input
          list="refs"
          required
          value={base}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setBase(e.target.value)}
        />
      </label>
      <label>
        Target revision
        <input
          list="refs"
          required
          value={head}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setHead(e.target.value)}
        />
      </label>
      <div className="chips">
        {project.refs.slice(0, 8).map((ref) => (
          <button key={ref} type="button" className="btn" onClick={() => setHead(ref)}>
            {ref}
          </button>
        ))}
      </div>
      <div className="between">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setBase(head);
            setHead(base);
          }}
        >
          <ArrowLeftRight />
          Swap
        </button>
        <button className="btn primary">
          <GitCompareArrows />
          Compare
        </button>
      </div>
    </form>
  );
}
function Simulate({
  a,
  selected,
  submit,
}: {
  a: Analysis;
  selected: string;
  submit: (s: Simulation) => void;
}) {
  const files = a.graph.modules.filter((m) => !a.removed.includes(m.path));
  const [path, setPath] = useState(files.find((m) => m.path === selected)?.path || files[0]?.path);
  const [symbol, setSymbol] = useState(0),
    [rename, setRename] = useState(false);
  const file = files.find((m) => m.path === path);
  if (!file) return <p>Select another target revision.</p>;
  const options = [...file.symbols, { kind: 'file' as const, name: path }];
  const item = options[symbol];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        submit({
          path,
          kind: item.kind,
          name: item.name,
          rename: rename ? String(data.get('name')) : undefined,
        });
      }}
    >
      <p>
        Test one hypothetical change against {short(a.head)}. Ripple evaluates the in-memory
        contract and keeps your files intact.
      </p>
      <label>
        File
        <select
          value={path}
          onChange={(e) => {
            setPath(e.target.value);
            setSymbol(0);
            setRename(false);
          }}
        >
          {files.map((f) => (
            <option key={f.path}>{f.path}</option>
          ))}
        </select>
      </label>
      <label>
        Target
        <select
          value={symbol}
          onChange={(e) => {
            setSymbol(Number(e.target.value));
            setRename(false);
          }}
        >
          {options.map((s, i) => (
            <option value={i} key={i}>
              {s.kind === 'file' ? 'Entire file' : s.kind + ' · ' + s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Operation
        <select
          value={rename ? 'rename' : 'remove'}
          onChange={(e) => setRename(e.target.value === 'rename')}
        >
          <option value="remove">Remove</option>
          {item.kind !== 'file' && <option value="rename">Rename</option>}
        </select>
      </label>
      {rename && (
        <label>
          Replacement {item.kind === 'route' ? '(method and path)' : 'name'}
          <input
            name="name"
            required
            maxLength={180}
            placeholder={item.kind === 'route' ? 'GET /api/me' : 'accountId'}
          />
        </label>
      )}
      <button className="btn primary">
        <FlaskConical />
        Run simulation
      </button>
    </form>
  );
}
function App() {
  const [projects, setProjects] = useState<Listing[]>([]),
    [project, setProject] = useState<Project>();
  const [a, setAnalysis] = useState<Analysis>(),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState<Page>(graph);
  const [refs, setRefs] = useState(['', '']),
    [modal, show] = useState<Dialog>(),
    [file, setFile] = useState({ path: '', line: undefined as number | undefined });
  const [busy, setBusy] = useState('Opening workspace'),
    [error, setError] = useState(''),
    [toast, message] = useState('');
  const [dark, setDark] = useState(localStorage.getItem('ripple-theme') === 'dark');
  const [menu, setMenu] = useState(false),
    [mini, setMini] = useState(false),
    [picker, setPicker] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const lock = useRef(false);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('ripple-theme', dark ? 'dark' : 'light');
  }, [dark]);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => message(''), 3200);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  async function work(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setError('');
    setBusy('Working…');
    try {
      await fn();
      show(undefined);
      setPicker(false);
      setMenu(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to complete request.');
    } finally {
      setBusy('');
      lock.current = false;
    }
  }
  function display(result: Analysis) {
    setAnalysis(result);
    setSelected(result.findings[0]?.path || result.changed[0] || result.graph.modules[0].path);
    setPage(graph);
  }
  async function analyze(p: Project, base: string, head: string, simulation?: Simulation) {
    const value = await api<Analysis>('projects/' + p.id + '/analyze', {
      base,
      head,
      simulation,
      socket: socket.id,
    });
    setProject(p);
    setRefs([base, head]);
    display(value);
  }
  async function openProject(p: Project) {
    const head = p.sample ? 'feat/customer-id' : 'HEAD';
    const base = p.sample ? 'main' : p.suggestedBase || head;
    try {
      await analyze(p, base, head);
    } catch (e) {
      if (p.sample || base === head) throw e;
      await analyze(p, head, head);
      message('Previous revision unavailable. Showing all files at HEAD.');
    }
    setReports(await api<Report[]>('projects/' + p.id + '/reports'));
    sessionStorage.setItem('ripple-project', p.id);
  }
  const init = () =>
    work(async () => {
      const list = await api<Listing[]>('projects');
      setProjects(list);
      const last = list.find((p) => p.id === sessionStorage.getItem('ripple-project'));
      try {
        await openProject(await api<Project>('projects/' + (last?.id || 'orbit')));
      } catch (e) {
        if (!last || last.sample) throw e;
        await openProject(await api<Project>('projects/orbit'));
        message('Could not reopen ' + last.name + '. Select it to retry.');
      }
    });
  useEffect(() => {
    const progress = (step: string) => {
      if (lock.current) setBusy(step);
    };
    socket.on('progress', progress);
    void init();
    return () => {
      socket.off('progress', progress);
    };
  }, []);
  function source(path: string, line?: number) {
    setFile({ path, line });
    show('Source');
  }
  function dismiss() {
    show(undefined);
    setError('');
  }
  const alert = error && (
    <div className="error" role="alert">
      {error}
      <button aria-label="Dismiss error" onClick={() => setError('')}>
        <X />
      </button>
    </div>
  );
  if (!a || !project)
    return (
      <div className="startup">
        <img width="50" src="/ripple.svg" />
        <strong>Ripple</strong>
        {alert || busy}
        {error && (
          <button className="btn" onClick={init}>
            Retry
          </button>
        )}
      </div>
    );
  const projectPath = 'projects/' + project.id;
  function go(item: Page) {
    setPage(item);
    setPicker(false);
    setMenu(false);
  }
  const select = (path: string) => {
    setSelected(path);
    go(graph);
    if (matchMedia('(max-width:760px)').matches)
      requestAnimationFrame(() =>
        document
          .querySelector('.inspector')
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
      );
  };
  const view = { a, selected, select, source };
  const run = (base: string, head: string) => work(() => analyze(project, base, head));
  const save = () => show('Save report');
  const simulate = () => (a.simulation ? run(refs[0], refs[1]) : show('Simulate change'));
  const badges = [0, a.changed.length, impactedTests(a).length, 0, 0, reports.length];
  const pretty = (ref: string) => (/^[\da-f]{40,64}$/.test(ref) ? short(ref) : ref);

  return (
    <div className={`shell ${mini ? 'collapsed' : ''} ${menu ? 'opened' : ''}`}>
      {menu && (
        <button className="scrim" aria-label="Close navigation" onClick={() => setMenu(false)} />
      )}
      <nav>
        <button className="brand" onClick={() => go(graph)}>
          <img src="/ripple.svg" />
          Ripple
        </button>
        <div className="repo">
          <button className="repo-select" onClick={() => setPicker(!picker)}>
            <FolderGit2 />
            <span>{project.name}</span>
            <ChevronDown />
          </button>
          {picker && (
            <div className="popover">
              {projects.map((p) => (
                <button
                  key={p.id}
                  title={p.location}
                  onClick={() =>
                    work(async () => openProject(await api<Project>('projects/' + p.id)))
                  }
                >
                  {p.name} {project.id === p.id && <Check />}
                </button>
              ))}
              <button onClick={() => show('Add repository')}>
                <Plus />
                Add repository
              </button>
            </div>
          )}
        </div>
        {navigation.map((item, i) => {
          const Icon = icons[i];
          return (
            <React.Fragment key={item}>
              {[0, 4].includes(i) && <h4>{i ? 'Library' : 'Analysis'}</h4>}
              <button
                className={'nav-item ' + (page === item ? 'active' : '')}
                onClick={() => go(item)}
              >
                <Icon />
                {item}
                {badges[i] > 0 && <span className="pill">{badges[i]}</span>}
              </button>
            </React.Fragment>
          );
        })}
        <div className="bottom">
          <button className="nav-item" onClick={() => show('Add repository')}>
            <Plus />
            Add repository
          </button>
          <button className="nav-item" onClick={() => show('Guide')}>
            <BookOpen />
            Quick guide
          </button>
          <div className="connection">
            <i /> Local workspace
          </div>
        </div>
      </nav>
      <main onClick={() => picker && setPicker(false)}>
        <header>
          <button
            className="icon"
            title="Toggle sidebar"
            onClick={() =>
              matchMedia('(max-width: 980px)').matches ? setMenu(!menu) : setMini(!mini)
            }
          >
            <PanelLeft />
          </button>
          <span className="divider" />
          <span className="crumb" title={project.location}>
            {project.name}
          </span>
          <ChevronRight size={14} />
          <b>{page}</b>
          <div className="spacer" />
          {project.sample && (
            <span className="sample">
              <Box size={14} />
              Sample repo
            </span>
          )}
          <button
            className="icon"
            title="Refresh repository"
            onClick={() =>
              work(async () => {
                const p = await api<Project>(projectPath + '/refresh', {});
                await analyze(p, refs[0], refs[1]);
                message('Repository refreshed');
              })
            }
          >
            <RefreshCw />
          </button>
          <button className="icon" title="Toggle theme" onClick={() => setDark(!dark)}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <button className="icon" title="Quick guide" onClick={() => show('Guide')}>
            <CircleHelp />
          </button>
        </header>
        <div className="body">
          <div className="page-title">
            <div className="heading">
              <h1>{page}</h1>
              {a.changed.length > 0 && page === graph && (
                <button
                  className={'risk-label ' + (a.versions.newNew.length ? 'high' : '')}
                  title={risk(a).reason}
                  onClick={() => go('Release plan')}
                >
                  <i />
                  {risk(a).title}
                </button>
              )}
            </div>
            <div className="actions">
              <button className="btn" onClick={save}>
                <Bookmark />
                Save report
              </button>
              <button className="btn primary" onClick={simulate}>
                {a.simulation ? (
                  <>
                    <X />
                    Exit simulation
                  </>
                ) : (
                  <>
                    <FlaskConical />
                    Simulate change
                  </>
                )}
              </button>
            </div>
          </div>
          <div className="comparebar">
            <button
              title="Compare revisions"
              className="branches"
              onClick={() => show('Compare revisions')}
            >
              <GitBranch />
              <span>{pretty(refs[0])}</span>
              <ArrowRight />
              <span>{pretty(refs[1])}</span>
              <ChevronDown />
            </button>
            {a.simulation && <span className="warning">What-if · {a.simulation.name}</span>}
            <div className="spacer" />
            <button
              className="metric"
              onClick={() => go('Changes')}
              title="Changed JS, TS, HTML and CSS sources"
            >
              <FileDiff />
              {a.changed.length} changed
            </button>
            <button className="metric" onClick={() => go(graph)}>
              <Network />
              {
                a.impacts.filter(
                  (i) =>
                    i.depth > 0 &&
                    !a.graph.modules.some((m) => m.path === i.path && (m.helper || m.test)),
                ).length
              }{' '}
              affected
            </button>
            <button className="metric" onClick={() => go('Test impact')}>
              <TestTubeDiagonal />
              {impactedTests(a).length} tests
            </button>
            {a.graph.warnings.length > 0 && (
              <button className="warning" onClick={() => show('Analysis notes')}>
                <TriangleAlert />
                {a.omittedCount
                  ? 'Partial · ' + a.omittedCount + ' excluded'
                  : a.graph.warnings.length + ' notes'}
              </button>
            )}
          </div>
          {!modal && alert}
          {page === graph ? (
            <div className="workspace">
              <Graph key={a.base + a.head + JSON.stringify(a.simulation)} {...view} />
              <Inspector key={selected} {...view} project={project.id} simulate={simulate} />
            </div>
          ) : (
            <div className="content">
              {page === 'Changes' && <Changes {...view} />}
              {page === 'Test impact' && <Tests {...view} />}
              {page === 'Release plan' && <Release {...view} />}
              {page === 'History' && <History project={project} a={a} run={run} />}
              {page === 'Reports' && (
                <Reports
                  items={reports}
                  save={save}
                  open={(id) =>
                    work(async () => {
                      const report = await api<Report>('reports/' + id);
                      setRefs([report.analysis.base, report.analysis.head]);
                      display(report.analysis);
                      message('Opened ' + report.title);
                    })
                  }
                  remove={(id) =>
                    work(async () => {
                      await api('reports/' + id, undefined, 'DELETE');
                      setReports(reports.filter((r) => r.id !== id));
                    })
                  }
                />
              )}
            </div>
          )}
        </div>
      </main>
      {modal && (
        <Modal
          title={modal === 'Source' ? file.path : modal}
          wide={modal === 'Source'}
          close={dismiss}
        >
          {modal === 'Compare revisions' && (
            <Compare project={project} start={refs[0]} end={refs[1]} run={run} />
          )}
          {modal === 'Simulate change' && (
            <Simulate
              a={a}
              selected={selected}
              submit={(sim) => work(() => analyze(project, refs[0], refs[1], sim))}
            />
          )}
          {modal === 'Source' && (
            <Suspense fallback={<p>Loading editor…</p>}>
              <Source a={a} project={project.id} dark={dark} {...file} />
            </Suspense>
          )}
          {modal === 'Save report' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const title = String(new FormData(e.currentTarget).get('title'));
                work(async () => {
                  const report = await api<Report>(projectPath + '/analyze', {
                    head: a.head,
                    base: a.base,
                    simulation: a.simulation,
                    save: title,
                  });
                  setReports([report, ...reports]);
                  message('Saved to Reports');
                });
              }}
            >
              <label>
                Report name
                <input
                  required
                  name="title"
                  maxLength={100}
                  defaultValue={
                    project.name +
                    ' · ' +
                    (a.simulation
                      ? 'What-if ' + a.simulation.name
                      : short(a.base) + ' → ' + short(a.head))
                  }
                />
              </label>
              <div className="between">
                <Export a={a} />
                <button className="btn primary">Save report</button>
              </div>
            </form>
          )}
          {modal === 'Add repository' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                const location = String(form.get('location')).trim();
                const useGitHubCLI = form.has('useGitHubCLI');
                work(async () => {
                  setBusy('Reading repository and commit history…');
                  const p = await api<Project>('projects', { location, useGitHubCLI });
                  setProjects(await api<Listing[]>('projects'));
                  await openProject(p);
                  message(
                    p.suggestedBase === 'HEAD'
                      ? 'Opened ' + p.name + ' at HEAD'
                      : 'Opened ' + p.name + ' · Latest source change',
                  );
                });
              }}
            >
              <p>
                Paste a GitHub URL or the full path to a local Git folder. Ripple reads committed
                JavaScript, TypeScript, HTML and CSS.
              </p>
              <label>
                Repository URL or absolute path
                <input
                  name="location"
                  placeholder="https://github.com/owner/repo"
                  required
                  disabled={!!busy}
                />
              </label>
              <label className="github-access">
                <input type="checkbox" name="useGitHubCLI" disabled={!!busy} />
                <span>
                  Use GitHub CLI for private repositories
                  <small>
                    Uses your existing gh sign-in for this repository. Never paste a token.
                  </small>
                </span>
              </label>
              <small>
                GitHub clones stay on disk. Source snapshots are saved in MongoDB. Projects over 600
                files, 512 KiB per file or 6 MiB total open with partial results.
              </small>
              <button className="btn primary" disabled={!!busy}>
                {busy ? <LoaderCircle /> : <Plus />}
                {busy ? 'Opening repository…' : 'Add repository'}
              </button>
            </form>
          )}
          {modal === 'Analysis notes' && (
            <div className="notes">
              {a.graph.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
          )}
          {modal === 'Guide' && (
            <div className="guide">
              <h3>Explore a change</h3>
              <p>
                Open orbit-store to see a renamed response field. Select the revision pair to
                compare main with fix/consumers and check Release plan.
              </p>
              <h3>Follow the ripple</h3>
              <p>
                Lines run from a dependency to its consumers. Drag nodes, scroll to zoom or
                double-click a file for its source. The graph combines both revisions to retain
                broken paths. Search includes hidden files.
              </p>
              <h3>Try a what-if</h3>
              <p>
                Simulate a removal or rename at the target revision. Test impact lists related
                tests. Review warnings and run tests before making a release decision.
              </p>
              <p>
                Ripple compares HEAD with the parent of the latest source change. It follows
                relative imports, common API patterns, HTML scripts and stylesheets. Dynamic calls
                and aliases may be missed.
              </p>
            </div>
          )}
          {alert}
          {busy && <p>{busy}</p>}
        </Modal>
      )}
      {busy && (
        <div className="busy">
          <LoaderCircle />
          {busy}
        </div>
      )}
      {toast && (
        <div role="status" className="toast">
          <Check />
          {toast}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
