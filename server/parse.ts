import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { posix } from 'node:path';
import { webImports } from './web';
import type { Graph, Link, ModuleInfo, Snapshot, SymbolInfo } from '../shared/model';

type Dependency = { spec: string; line: number; names: string[]; route?: boolean };
type Parsed = ModuleInfo & { dependencies: Dependency[]; fields: Set<string> };
const lineOf = (node: t.Node) => node.loc?.start.line ?? 1;
const key = (node: t.Node | null | undefined) =>
  t.isIdentifier(node) ? node.name : t.isStringLiteral(node) ? node.value : '';
function member(node: t.Node | undefined | null): string {
  if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node))
    return member(node.object) + '.' + key(node.property);
  return key(node);
}
function literal(node: t.Node | undefined) {
  if (t.isStringLiteral(node)) return node.value;
  if (t.isTemplateLiteral(node)) return node.quasis.map((q) => q.value.raw).join(':id');
}
const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
// Ignore unsupported bundler assets unless a snapshot contains the referenced file.
const assetImport =
  /\.(?:css|scss|sass|less|json|svg|png|jpe?g|gif|webp|ico|woff2?|ttf)(?:[?#].*)?$/i;
function read(path: string, text: string): Parsed {
  const symbols: SymbolInfo[] = [],
    dependencies: Dependency[] = [];
  const fields = new Set<string>();
  const result: Parsed = {
    path,
    symbols,
    dependencies,
    fields,
    test: /\.(spec|test)\.[cm]?[jt]sx?$/i.test(path),
    helper: /(^|\/)(__tests__|tests?)\//i.test(path),
  };
  function add(kind: SymbolInfo['kind'], name: string, node: t.Node, signature?: string) {
    if (name && !symbols.some((s) => s.kind === kind && s.name === name))
      symbols.push({ kind, name, line: lineOf(node), signature });
  }
  function objectFields(obj: t.Node | undefined, kind: 'schema' | 'response') {
    if (t.isObjectExpression(obj))
      for (const p of obj.properties) if (t.isObjectProperty(p)) add(kind, key(p.key), p);
  }
  function exported(node: t.Node, name: string, fn?: t.Node | null) {
    const signature =
      fn && t.isFunction(fn)
        ? fn.params.map((p) => text.slice(p.start!, p.end!).trim()).join(', ')
        : undefined;
    add('export', name, node, signature);
  }
  function visit(node: t.Node, parent?: t.Node) {
    const line = lineOf(node);
    if (
      t.isImportDeclaration(node) ||
      t.isExportAllDeclaration(node) ||
      (t.isExportNamedDeclaration(node) && node.source)
    ) {
      const names = t.isExportAllDeclaration(node)
        ? []
        : node.specifiers.map((s) =>
            t.isImportSpecifier(s)
              ? key(s.imported)
              : t.isExportSpecifier(s)
                ? key(s.local)
                : t.isImportDefaultSpecifier(s)
                  ? 'default'
                  : '*',
          );
      dependencies.push({ spec: node.source!.value, line, names });
    }
    if (t.isExportDefaultDeclaration(node)) exported(node, 'default', node.declaration);
    if (t.isExportNamedDeclaration(node)) {
      const d = node.declaration;
      if (
        t.isFunctionDeclaration(d) ||
        t.isClassDeclaration(d) ||
        t.isTSTypeAliasDeclaration(d) ||
        t.isTSInterfaceDeclaration(d)
      )
        exported(d, key(d.id), d);
      if (t.isVariableDeclaration(d))
        for (const decl of d.declarations) exported(decl, key(decl.id), decl.init);
      for (const s of node.specifiers) exported(s, key(s.exported));
    }
    if (t.isAssignmentExpression(node)) {
      const left = member(node.left);
      if (left === 'module.exports') {
        exported(node, 'default', node.right);
        if (t.isObjectExpression(node.right))
          for (const p of node.right.properties) if (!t.isSpreadElement(p)) exported(p, key(p.key));
      } else if (/^(module\.)?exports\.\w+$/.test(left))
        exported(node, left.split('.').pop()!, node.right);
    }
    if (t.isObjectPattern(node))
      for (const p of node.properties) if (t.isObjectProperty(p)) fields.add(key(p.key));
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
      fields.add(key(node.property));
      if (member(node.object) === 'process.env') add('env', key(node.property), node);
    }
    if (t.isNewExpression(node) && /(^|\.)Schema$/.test(member(node.callee)))
      objectFields(node.arguments[0], 'schema');
    if (t.isCallExpression(node)) {
      if (result.helper && /^(it|test|describe)(\.|$)/.test(member(node.callee)))
        result.test = true;
      const callee = member(node.callee);
      const [arg, options] = node.arguments;
      const spec = literal(arg);
      if (callee.endsWith('.json') || callee.endsWith('.send')) objectFields(arg, 'response');
      if (spec && (callee === 'require' || t.isImport(node.callee))) {
        const id = t.isVariableDeclarator(parent) ? parent.id : null;
        const names = t.isObjectPattern(id)
          ? id.properties
              .filter((p): p is t.ObjectProperty => t.isObjectProperty(p))
              .map((p) => key(p.key))
          : [];
        dependencies.push({ spec, line, names });
      }
      const [owner, method] = callee.split('.');
      if (spec && methods.includes(method) && ['app', 'router', 'server'].includes(owner))
        add('route', method.toUpperCase() + ' ' + spec, node);
      if (
        spec &&
        (callee === 'fetch' ||
          (['axios', 'api', 'http', 'client'].includes(owner) && methods.includes(method)))
      ) {
        let verb = method || 'get';
        if (callee === 'fetch' && t.isObjectExpression(options)) {
          for (const p of options.properties)
            if (t.isObjectProperty(p) && key(p.key) === 'method') verb = literal(p.value) || verb;
        }
        dependencies.push({
          spec: verb.toUpperCase() + ' ' + spec.split('?')[0],
          route: true,
          names: [],
          line,
        });
      }
    }
    for (const k of t.VISITOR_KEYS[node.type] || []) {
      const child = (node as unknown as Record<string, t.Node | t.Node[]>)[k];
      if (Array.isArray(child)) {
        for (const c of child) if (c) visit(c, node);
      } else if (child) visit(child, node);
    }
  }
  try {
    if (/\.(?:html?|css)$/i.test(path)) {
      result.dependencies = webImports(path, text);
      return result;
    }
    const ast = parse(text, {
      sourceType: 'unambiguous',
      plugins: [
        'typescript',
        'decorators-legacy',
        ...(/\.([cm]?ts)$/.test(path) ? [] : (['jsx'] as const)),
      ],
    });
    visit(ast.program);
  } catch (e) {
    result.error = e instanceof Error ? e.message : 'Parse failed';
    symbols.length = 0;
    dependencies.length = 0;
  }
  return result;
}
function resolve(path: string, spec: string, paths: Set<string>) {
  const root = posix.join(posix.dirname(path), spec);
  if (paths.has(root)) return root;
  const stem = root.replace(/\.[cm]?jsx?$/, '');
  for (const base of [stem, root, root + '/index'])
    for (const ext of ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts']) {
      if (paths.has(base + '.' + ext)) return base + '.' + ext;
    }
}
export function routeMatches(pattern: string, route: string) {
  const chunks = route.split('/');
  const expected = pattern.split('/');
  return (
    chunks.length === expected.length &&
    expected.every((p, i) => p === chunks[i] || (p.startsWith(':') && !!chunks[i]))
  );
}
export function parseGraph(snapshot: Snapshot, fallback?: Graph): Graph {
  const parsed = snapshot.files.map((f) => read(f.path, f.text));
  const paths = new Set(parsed.map((f) => f.path));
  const routes = parsed.flatMap((m) =>
    m.symbols.filter((s) => s.kind === 'route').map((s) => ({ name: s.name, path: m.path })),
  );
  const links: Link[] = [],
    warnings: string[] = [];
  for (const m of parsed) {
    if (m.error) warnings.push(m.path + ' · ' + m.error);
    for (const dep of m.dependencies) {
      if (!dep.route && !dep.spec.startsWith('.')) continue;
      let targets = dep.route
        ? routes.filter((r) => routeMatches(r.name, dep.spec)).map((r) => r.path)
        : [resolve(m.path, dep.spec.split(/[?#]/)[0], paths)];
      if (!targets[0]) {
        // Preserve the old provider for callers that still request a removed contract.
        targets =
          fallback?.links.filter((l) => l.from === m.path && l.via === dep.spec).map((l) => l.to) ??
          [];
        if (
          !dep.route &&
          !targets.length &&
          assetImport.test(dep.spec) &&
          !/\.(?:html?|css)$/i.test(m.path)
        )
          continue;
        warnings.push(m.path + ':' + dep.line + ' · Unresolved ' + dep.spec);
      }
      for (const to of targets)
        if (to && to !== m.path)
          links.push({
            from: m.path,
            to,
            line: dep.line,
            via: dep.spec,
            names: dep.names,
            fields: dep.route ? [...m.fields] : [],
          });
    }
  }
  return { modules: parsed.map(({ dependencies, fields, ...m }) => m), links, warnings };
}
