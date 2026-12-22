import { useEffect, useRef, useState } from 'react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import Worker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution';
import 'monaco-editor/esm/vs/basic-languages/html/html.contribution';
import 'monaco-editor/esm/vs/basic-languages/css/css.contribution';
import { useCode } from './Inspector';
import type { Analysis } from '../shared/model';
import { short } from '../shared/model';
self.MonacoEnvironment = { getWorker: () => new Worker() };
export default function Source({
  a,
  project,
  path,
  line,
  dark,
}: {
  a: Analysis;
  project: string;
  path: string;
  line?: number;
  dark: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const code = useCode(project, a, path);
  const [diff, setDiff] = useState(!line && !a.simulation && a.changed.includes(path));
  useEffect(() => {
    if (!code || !ref.current) return;
    const language = /\.html?$/i.test(path)
      ? 'html'
      : /\.css$/i.test(path)
        ? 'css'
        : /\.([cm]?ts)x?$/i.test(path)
          ? 'typescript'
          : 'javascript';
    const options = {
      readOnly: true,
      automaticLayout: true,
      minimap: { enabled: false },
      theme: dark ? 'vs-dark' : 'vs',
      fontSize: 13,
      scrollBeyondLastLine: false,
      language,
      domReadOnly: true,
    };
    if (diff) {
      const editor = monaco.editor.createDiffEditor(ref.current, {
        ...options,
        renderSideBySide: innerWidth > 800,
      });
      const original = monaco.editor.createModel(code.before, language);
      const modified = monaco.editor.createModel(code.after, language);
      editor.setModel({ original, modified });
      return () => {
        editor.dispose();
        original.dispose();
        modified.dispose();
      };
    }
    const editor = monaco.editor.create(ref.current, {
      ...options,
      value: a.removed.includes(path) ? code.before : code.after,
    });
    if (line) {
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.revealLineInCenter(line);
    }
    return () => editor.dispose();
  }, [code, diff, line, dark, path]);
  return (
    <>
      <div className="between sourcebar">
        <code>
          {short(a.base)} → {short(a.head)}
        </code>
        {a.simulation ? (
          <small>Original source · hypothetical change</small>
        ) : (
          <button className="btn" onClick={() => setDiff(!diff)}>
            {diff ? 'Show source' : 'Compare revisions'}
          </button>
        )}
      </div>
      {code?.error ? <p>{code.error}</p> : <div className="editor" ref={ref} />}
    </>
  );
}
