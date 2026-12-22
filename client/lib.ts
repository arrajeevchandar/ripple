import type { Analysis, ModuleInfo } from '../shared/model';
import {
  FileCode2,
  PanelsTopLeft,
  Braces,
  Database,
  TestTubeDiagonal,
  Globe,
  Box,
} from 'lucide-react';
export const navigation = [
  'Impact graph',
  'Changes',
  'Test impact',
  'Release plan',
  'History',
  'Reports',
] as const;
export type Page = (typeof navigation)[number];
export type Status = 'changed' | 'direct' | 'indirect' | 'clear';
export const statusLabels = {
  changed: 'Changed',
  direct: 'Direct',
  indirect: 'Indirect',
  clear: 'Unchanged',
};
export function status(a: Analysis, path: string): Status {
  const match = a.impacts.find((i) => i.path === path);
  if (!match) return 'clear';
  return match.depth === 0 ? 'changed' : match.depth === 1 ? 'direct' : 'indirect';
}
export function fileKind(m: ModuleInfo): [typeof Box, string] {
  if (/\.html?$/i.test(m.path)) return [PanelsTopLeft, 'HTML page'];
  if (/\.css$/i.test(m.path)) return [FileCode2, 'Stylesheet'];
  if (m.helper && !m.test) return [FileCode2, 'Test helper'];
  if (m.test) return [TestTubeDiagonal, 'Test'];
  if (m.symbols.some((s) => s.kind === 'route')) return [Globe, 'API route'];
  if (m.symbols.some((s) => s.kind === 'schema')) return [Database, 'Schema'];
  if (/\.[jt]sx$/.test(m.path)) return [PanelsTopLeft, 'Component'];
  if (/(^|\/)use[A-Z]/.test(m.path)) return [Braces, 'Hook'];
  if (m.path.includes('services/')) return [Box, 'Service'];
  return [FileCode2, 'Module'];
}
export async function api<T>(
  path: string,
  data?: unknown,
  method = data ? 'POST' : 'GET',
): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(data),
  });
  if (res.status === 204) return undefined as T;
  const value = await res.json();
  if (!res.ok) throw Error(value.error || 'Unable to load the analysis.');
  return value;
}
export function linksFor(a: Analysis) {
  const entries = new Map<string, (typeof a.graph.links)[number]>();
  for (const edge of [...a.previousLinks, ...a.graph.links])
    entries.set(JSON.stringify([edge.from, edge.to]), edge);
  return [...entries.values()];
}
export function cycleThrough(a: Analysis, path: string) {
  const adjacency = new Map<string, string[]>();
  for (const l of a.graph.links) adjacency.set(l.from, [...(adjacency.get(l.from) || []), l.to]);
  const visited = new Set([path]);
  const queue = [[path]];
  for (const trail of queue) {
    for (const next of adjacency.get(trail[trail.length - 1]) || []) {
      if (next === path) return [...trail, path];
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...trail, next]);
      }
    }
  }
}
export function risk(a: Analysis) {
  if (a.versions.newNew.length)
    return { title: 'High risk', reason: 'Target callers reference a missing contract.' };
  if (a.graph.warnings.length)
    return { title: 'Incomplete', reason: 'Some files or dependencies could not be analyzed.' };
  if (a.versions.newOld.length || a.versions.oldNew.length)
    return {
      title: 'Rollout risk',
      reason: 'A mixed deployment has at least one potential conflict.',
    };
  if (a.findings.length)
    return { title: 'Review', reason: 'Changed contracts require manual verification.' };
  return { title: 'Low signal', reason: 'No conflicts were detected in the supported contracts.' };
}
export const impactedTests = (a: Analysis) =>
  a.graph.modules.filter((m) => m.test && status(a, m.path) !== 'clear');
export const getFile = (a: Analysis, path: string) => a.graph.modules.find((m) => m.path === path)!;
export type ViewProps = {
  a: Analysis;
  select: (path: string) => void;
  selected: string;
  source: (path: string, line?: number) => void;
};
