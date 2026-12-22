import type { Analysis, Finding, Graph, Impact, Link, Simulation, Snapshot } from '../shared/model';
import { parseGraph, routeMatches } from './parse';

export class InputError extends Error {}
function simulate(graph: Graph, change: Simulation) {
  const copy = structuredClone(graph);
  const file = copy.modules.find((m) => m.path === change.path);
  if (!file) throw new InputError('Choose a file from the target revision.');
  if (change.kind === 'file') {
    if (change.rename) throw new InputError('File simulation supports removal only.');
    copy.modules = copy.modules.filter((m) => m !== file);
    copy.links = copy.links.filter((l) => l.from !== file.path);
  } else {
    const symbol = file.symbols.find((s) => s.kind === change.kind && s.name === change.name);
    if (!symbol) throw new InputError('Choose a symbol from the target revision.');
    if (
      change.rename &&
      change.kind === 'route' &&
      !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/\S*$/.test(change.rename)
    )
      throw new InputError('Include the HTTP method and path, for example GET /api/me.');
    if (change.rename) {
      if (file.symbols.some((s) => s.kind === change.kind && s.name === change.rename))
        throw new InputError('Choose a new, unique name.');
      symbol.name = change.rename;
    } else file.symbols = file.symbols.filter((s) => s !== symbol);
  }
  return copy;
}
function compare(before: Graph, after: Graph): Finding[] {
  const files = new Map(after.modules.map((m) => [m.path, m]));
  const findings: Finding[] = [];
  for (const old of before.modules) {
    const path = old.path,
      next = files.get(path);
    if (!next) {
      findings.push({ path, kind: 'file', name: path, line: 1, detail: 'File removed' });
      continue;
    }
    if (old.error || next.error) continue;
    for (const symbol of old.symbols) {
      const current = next.symbols.find((s) => s.kind === symbol.kind && s.name === symbol.name);
      if (!current) {
        const candidates = next.symbols.filter(
          (s) =>
            s.kind === symbol.kind &&
            !old.symbols.some((o) => o.kind === s.kind && o.name === s.name),
        );
        const replacement = candidates.length === 1 ? candidates[0].name : undefined;
        findings.push({
          ...symbol,
          path,
          detail: replacement ? 'Possible rename' : 'Removed',
          replacement,
        });
      } else if (current.signature !== symbol.signature) {
        findings.push({
          ...symbol,
          path,
          detail: `Parameters changed from (${symbol.signature ?? ''}) to (${current.signature ?? ''})`,
        });
      }
    }
  }
  return findings;
}

function checkContracts(consumers: Graph, providers: Graph, known: Map<string, Set<string>>) {
  const files = new Map(providers.modules.map((m) => [m.path, m]));
  const conflicts: Link[] = [];
  for (const link of consumers.links) {
    const target = files.get(link.to);
    if (target?.error) continue;
    const symbols = target?.symbols || [];
    const missing: string[] = [];
    if (!target) missing.push('file');
    else if (!link.via.startsWith('.')) {
      if (!symbols.some((s) => s.kind === 'route' && routeMatches(s.name, link.via)))
        missing.push(link.via);
      for (const field of link.fields)
        if (
          known.get(link.to)?.has(field) &&
          !symbols.some((s) => s.kind === 'response' && s.name === field)
        )
          missing.push(field);
    } else {
      for (const name of link.names)
        if (name !== '*' && !symbols.some((s) => s.kind === 'export' && s.name === name))
          missing.push(name);
    }
    if (missing.length) conflicts.push({ ...link, names: missing });
  }
  return conflicts;
}
const linkKey = (link: Link) => [link.from, link.to, link.via, link.line].join('\0');
function impact(links: Link[], roots: string[], findings: Finding[]) {
  const reverse = new Map<string, Link[]>();
  for (const l of links) {
    if (!reverse.has(l.to)) reverse.set(l.to, []);
    reverse.get(l.to)!.push(l);
  }
  const queue: Impact[] = roots.map((path) => ({ path, depth: 0, origin: path }));
  const visited = new Map(queue.map((i) => [i.path, i]));
  for (const parent of queue) {
    for (const link of reverse.get(parent.path) || []) {
      const path = link.from;
      const evidence =
        parent.depth === 0
          ? findings.find(
              (f) =>
                f.path === link.to &&
                (f.kind === 'file' ||
                  (f.kind === 'route' && routeMatches(f.name, link.via)) ||
                  (f.kind === 'export' && link.names.includes(f.name)) ||
                  (f.kind === 'response' && link.fields.includes(f.name))),
            )?.name
          : undefined;
      const prev = visited.get(path);
      if (prev) {
        if (evidence && prev.depth === 1 && !prev.evidence)
          Object.assign(prev, { evidence, via: link, origin: parent.origin });
        continue;
      }
      const next = { path, depth: parent.depth + 1, origin: parent.origin, via: link, evidence };
      visited.set(path, next);
      queue.push(next);
    }
  }
  return queue;
}
export function analyze(base: Snapshot, head: Snapshot, simulation?: Simulation): Analysis {
  // A path left out for size reasons must never look like a deletion or addition.
  const omitted = new Set([...(base.omitted || []), ...(head.omitted || [])]);
  if (omitted.size) {
    const scope = (s: Snapshot) => ({ ...s, files: s.files.filter((f) => !omitted.has(f.path)) });
    base = scope(base);
    head = scope(head);
    if (!base.files.length && !head.files.length)
      throw new InputError(
        'These revisions have no comparable sources within the analysis limits.',
      );
  }
  const old = parseGraph(base);
  const current = base.sha === head.sha ? old : parseGraph(head, old);
  const next = simulation ? simulate(current, simulation) : current;
  const original = simulation ? current : old;
  const previous = new Map(base.files.map((f) => [f.path, f.text]));
  const paths = new Set(head.files.map((f) => f.path));
  const added = simulation
    ? []
    : head.files.filter((f) => !previous.has(f.path)).map((f) => f.path);
  const removed = original.modules.filter((m) => !next.modules.some((n) => n.path === m.path));
  const changed = simulation
    ? [simulation.path]
    : [
        ...head.files.filter((f) => previous.get(f.path) !== f.text).map((f) => f.path),
        ...base.files.filter((f) => !paths.has(f.path)).map((f) => f.path),
      ];
  const findings = compare(original, next);
  const graph: Graph = {
    modules: [...next.modules, ...removed],
    links: next.links,
    warnings: [...new Set([...next.warnings, ...original.warnings])],
  };
  if (omitted.size) {
    graph.warnings.unshift(
      'Partial analysis · ' +
        omitted.size +
        ' source paths excluded from both sides. Each revision includes up to 600 files, 512 KiB per file and 6 MiB total in Git tree order. Changes and dependencies outside this selection may be missing.',
    );
  }
  const union = new Map([...original.links, ...next.links].map((l) => [linkKey(l), l]));
  const known = new Map<string, Set<string>>();
  for (const m of [...original.modules, ...next.modules]) {
    if (!known.has(m.path)) known.set(m.path, new Set());
    for (const s of m.symbols) if (s.kind === 'response') known.get(m.path)!.add(s.name);
  }
  const versions = {
    oldOld: checkContracts(original, original, known),
    oldNew: checkContracts(original, next, known),
    newOld: checkContracts(next, original, known),
    newNew: checkContracts(next, next, known),
  };
  return {
    base: simulation ? head.sha : base.sha,
    head: head.sha,
    graph,
    changed,
    added,
    removed: removed.map((m) => m.path),
    findings,
    impacts: impact([...union.values()], changed, findings),
    versions,
    simulation,
    previousLinks: original.links,
    ...(omitted.size ? { omittedCount: omitted.size } : {}),
  };
}
