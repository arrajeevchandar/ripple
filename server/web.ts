import { posix } from 'node:path';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import postcss from 'postcss';

// Translate local browser paths into the same relative references used by JS imports.
export function webImports(path: string, text: string) {
  const dependencies: { spec: string; line: number; names: string[] }[] = [];
  function add(value: string | undefined, line = 1) {
    const ref = value?.trim().split(/[?#]/)[0];
    if (!ref || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(ref)) return;
    const relative = ref.startsWith('/') ? posix.relative(posix.dirname(path), ref.slice(1)) : ref;
    dependencies.push({
      spec: relative.startsWith('.') ? relative : './' + relative,
      line,
      names: [],
    });
  }
  if (/\.css$/i.test(path)) {
    postcss.parse(text, { from: undefined }).walkAtRules(/^import$/i, (rule) => {
      add(/^(?:url\(\s*)?["']?([^"'\s)]+)/i.exec(rule.params)?.[1], rule.source?.start?.line);
    });
  } else {
    const queue: DefaultTreeAdapterTypes.Node[] = [parse(text, { sourceCodeLocationInfo: true })];
    for (const el of queue) {
      if ('childNodes' in el) for (const child of el.childNodes) queue.push(child);
      if (!('tagName' in el)) continue;
      const attr = (name: string) => el.attrs.find((a) => a.name === name)?.value;
      if (el.tagName === 'script') add(attr('src'), el.sourceCodeLocation?.startLine);
      if (el.tagName === 'link' && /\bstylesheet\b/i.test(attr('rel') || ''))
        add(attr('href'), el.sourceCodeLocation?.startLine);
    }
  }
  return dependencies;
}
