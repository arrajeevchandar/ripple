export type Kind = 'route' | 'export' | 'response' | 'schema' | 'env' | 'file';
export type SymbolInfo = { kind: Kind; name: string; line: number; signature?: string };
export type Link = {
  from: string;
  to: string;
  line: number;
  via: string;
  names: string[];
  fields: string[];
};
export type Source = { path: string; text: string };
export type Snapshot = { files: Source[]; sha: string; omitted?: string[] };
export type ModuleInfo = {
  path: string;
  symbols: SymbolInfo[];
  test: boolean;
  helper?: boolean;
  error?: string;
};
export type Graph = { modules: ModuleInfo[]; links: Link[]; warnings: string[] };
export type Simulation = { path: string; kind: Kind; name: string; rename?: string };
export type Finding = SymbolInfo & { path: string; detail: string; replacement?: string };
export type Impact = { path: string; depth: number; via?: Link; evidence?: string; origin: string };
export type Analysis = {
  base: string;
  head: string;
  graph: Graph;
  changed: string[];
  added: string[];
  removed: string[];
  findings: Finding[];
  impacts: Impact[];
  simulation?: Simulation;
  versions: { oldOld: Link[]; oldNew: Link[]; newOld: Link[]; newNew: Link[] };
  previousLinks: Link[];
  omittedCount?: number;
};
export type Commit = { sha: string; date: string; message: string };
export type Project = {
  id: string;
  name: string;
  location: string;
  sample: boolean;
  refs: string[];
  suggestedBase?: string;
  commits: Commit[];
};
export type Report = {
  id: string;
  project: string;
  date: string;
  title: string;
  analysis: Analysis;
};
export const label = (path: string) => path.split('/').pop() || path;
export const short = (sha: string) => sha.slice(0, 7);
