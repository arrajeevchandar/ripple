import { useState, useMemo, useEffect } from 'react';
import dagre from '@dagrejs/dagre';
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useNodesState,
  type Node,
  type NodeProps,
  Panel,
} from '@xyflow/react';
import {
  Plus,
  Minus,
  Maximize,
  Minimize,
  Scan,
  Search,
  SlidersHorizontal,
  ChevronDown,
  X,
  Check,
  Layers3,
} from 'lucide-react';
import { fileKind, linksFor, status, statusLabels, type Status, type ViewProps } from './lib';
import { label, type ModuleInfo } from '../shared/model';

type FileNode = Node<{ file: ModuleInfo; state: Status }, 'file'>;

function Tile({ data: { file, state }, selected }: NodeProps<FileNode>) {
  const [Icon, kind] = fileKind(file);
  return (
    <div title={file.path} className={`tile ${state} ${selected ? 'chosen' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="file-icon">
        <Icon size={21} />
      </div>
      <div className="tile-text">
        <strong>{label(file.path)}</strong>
        <small>{kind}</small>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { file: Tile };
export default function Graph(props: ViewProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
function Canvas({ a, selected, select, source }: ViewProps) {
  const [all, setAll] = useState(a.graph.modules.length <= 10),
    [tests, setTests] = useState(false),
    [full, setFull] = useState(false);
  const [search, setSearch] = useState(''),
    [filters, setFilters] = useState(false);
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const [zoom, setZoom] = useState(1);
  const focusAll = all || !a.changed.length;
  const testView =
    tests || !a.impacts.some((i) => !a.graph.modules.find((m) => m.path === i.path)?.test);
  const [small, setSmall] = useState(innerWidth <= 760);
  useEffect(() => {
    function resize() {
      setSmall(innerWidth <= 760);
    }
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const layout = useMemo(() => {
    const width = small ? 136 : 195,
      height = small ? 54 : 70;
    const engine = new dagre.graphlib.Graph();
    engine.setGraph({
      rankdir: 'LR',
      ranksep: small ? 32 : 86,
      nodesep: small ? 62 : 43,
      marginx: 16,
      marginy: 16,
    });
    engine.setDefaultEdgeLabel(() => ({}));
    const visible = a.graph.modules.filter(
      (m) =>
        (testView || (!m.test && !m.helper) || a.changed.includes(m.path)) &&
        (focusAll || status(a, m.path) !== 'clear'),
    );
    for (const m of visible) engine.setNode(m.path, { width, height });
    const links = linksFor(a).filter((e) => engine.hasNode(e.from) && engine.hasNode(e.to));
    for (const l of links) engine.setEdge(l.to, l.from);
    dagre.layout(engine);
    const nodes: FileNode[] = visible.map((file) => {
      const { x, y } = engine.node(file.path);
      return {
        id: file.path,
        type: 'file',
        data: { file, state: status(a, file.path) },
        position: { x: x - width / 2, y: y - height / 2 },
        width,
        height,
      };
    });
    const edges = links.map((l, i) => {
      const dest = status(a, l.from);
      const active = dest !== 'clear' && status(a, l.to) !== 'clear';
      return {
        id: String(i),
        source: l.to,
        target: l.from,
        animated: active && !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        style: {
          stroke: active ? (dest === 'direct' ? '#f18a60' : '#9991ed') : '#9aa7bc',
          strokeWidth: active ? 2 : 1.5,
        },
      };
    });
    return { nodes, edges };
  }, [a, focusAll, testView, small]);
  const [nodes, setNodes, onNodesChange] = useNodesState(layout.nodes);
  useEffect(() => {
    setNodes(layout.nodes);
  }, [layout, setNodes]);
  useEffect(() => {
    const fit = () => {
      void fitView({ padding: 0.14, maxZoom: 1.22, duration: 180 });
    };
    const timer = setTimeout(fit, 120);
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFull(false);
        setSearch('');
        setFilters(false);
      }
    };
    window.addEventListener('resize', fit);
    window.addEventListener('keydown', escape);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', fit);
      window.removeEventListener('keydown', escape);
    };
  }, [layout, full, fitView]);
  useEffect(() => {
    if (!selected) return;
    const m = a.graph.modules.find((f) => f.path === selected);
    if (m?.test || m?.helper) setTests(true);
    if (status(a, selected) === 'clear') setAll(true);
  }, [selected, a]);
  const matches = search
    ? a.graph.modules
        .filter((m) => m.path.toLowerCase().includes(search.toLowerCase()))
        .slice(0, 15)
    : [];
  function jump(path: string) {
    select(path);
    setSearch('');
    setTimeout(() => fitView({ nodes: [{ id: path }], maxZoom: 1.22, duration: 350 }), 370);
  }
  return (
    <section className={`canvas ${full ? 'big' : ''}`}>
      <ReactFlow
        nodes={nodes.map((n) => ({ ...n, selected: n.id === selected }))}
        edges={layout.edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => select(n.id)}
        onNodeDoubleClick={(_, n) => source(n.id)}
        onPaneClick={() => {
          setFilters(false);
          setSearch('');
        }}
        onMoveEnd={(_, v) => setZoom(v.zoom)}
        fitView
        fitViewOptions={{ padding: 0.14, maxZoom: 1.22 }}
        minZoom={0.015}
        maxZoom={2.5}
        nodesConnectable={false}
        edgesFocusable={false}
        deleteKeyCode={null}
        onlyRenderVisibleElements
      >
        <Background color="var(--dot)" gap={21} size={1.1} />
        <Panel position="top-left">
          <div className="graph-tools">
            <div className="search-wrap">
              <label className="tool search">
                <Search size={16} />
                <input
                  aria-label="Find a file"
                  value={search}
                  placeholder="Find a file..."
                  onFocus={() => setFilters(false)}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && matches[0]) jump(matches[0].path);
                  }}
                />
                {search && (
                  <button aria-label="Clear search" onClick={() => setSearch('')}>
                    <X />
                  </button>
                )}
              </label>
              {search && (
                <div className="popover">
                  {matches.length ? (
                    matches.map((m) => (
                      <button key={m.path} onClick={() => jump(m.path)}>
                        {m.path}
                      </button>
                    ))
                  ) : (
                    <span>No matches</span>
                  )}
                </div>
              )}
            </div>
            <div className="search-wrap">
              <button
                className="tool"
                onClick={() => {
                  setFilters(!filters);
                  setSearch('');
                }}
              >
                <SlidersHorizontal /> <span>{focusAll ? 'All files' : 'Impacted'}</span>
                <ChevronDown size={13} />
              </button>
              {filters && (
                <div className="popover options">
                  <button
                    onClick={() => {
                      setAll(false);
                      setFilters(false);
                    }}
                    disabled={!a.changed.length}
                  >
                    Impacted files {!focusAll && <Check />}
                  </button>
                  <button
                    onClick={() => {
                      setAll(true);
                      setFilters(false);
                    }}
                  >
                    All files {focusAll && <Check />}
                  </button>
                  <button onClick={() => setTests(!testView)}>
                    Include tests {testView && <Check />}
                  </button>
                </div>
              )}
            </div>
          </div>
        </Panel>
        <Panel position="top-right">
          <button className="tool" title="Toggle fullscreen" onClick={() => setFull(!full)}>
            {full ? <Minimize /> : <Maximize />}
          </button>
        </Panel>
        <Panel position="bottom-left">
          <div className="tool zoom">
            <button title="Zoom out" onClick={() => zoomOut()}>
              <Minus />
            </button>
            <button title="Reset zoom" onClick={() => fitView({ padding: 0.14, maxZoom: 1.22 })}>
              {Math.round(zoom * 100)}%
            </button>
            <button title="Zoom in" onClick={() => zoomIn()}>
              <Plus />
            </button>
            <button title="Fit graph" onClick={() => fitView({ padding: 0.14, maxZoom: 1.22 })}>
              <Scan />
            </button>
          </div>
        </Panel>
        <Panel position="bottom-right">
          <span className="counts">
            <Layers3 size={14} />
            {nodes.length} files · {layout.edges.length} links
          </span>
        </Panel>
      </ReactFlow>
      <div className="legend">
        {(Object.keys(statusLabels) as Status[]).map((key) => (
          <span key={key} className={key}>
            <i />
            {statusLabels[key]}
          </span>
        ))}
      </div>
    </section>
  );
}
