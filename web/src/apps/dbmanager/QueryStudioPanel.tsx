import { useEffect, useRef, useState } from 'react';
import * as monaco from 'monaco-editor';
import Editor, { loader, type OnMount } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import { AlignLeft, Bookmark, Clock, FileSearch, Play, Plus, Save, Star, Trash2, X } from 'lucide-react';
import { api } from '../../api';
import type { DBQueryResult, DBSavedQuery, DBSchemaSnapshot } from '../../types';
import { Btn, Empty, ResultTable, errMsg, inputCls, notify, useDB } from './shared';

// Ensure Monaco runs fully offline even if the IDE module has not been loaded yet.
if (!self.MonacoEnvironment) {
  self.MonacoEnvironment = { getWorker: () => new editorWorker() };
}
loader.config({ monaco });

const SQL_KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'LIKE', 'ILIKE', 'BETWEEN', 'IS NULL', 'IS NOT NULL',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE',
  'CREATE INDEX', 'CREATE VIEW', 'JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'ON', 'GROUP BY', 'ORDER BY',
  'HAVING', 'LIMIT', 'OFFSET', 'DISTINCT', 'COUNT(*)', 'SUM', 'AVG', 'MIN', 'MAX', 'AS', 'ASC', 'DESC',
  'EXPLAIN', 'EXPLAIN ANALYZE', 'SHOW TABLES', 'SHOW DATABASES', 'UNION ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
];

/** Live schema reference consumed by the globally-registered completion provider. */
const schemaRef: { current: DBSchemaSnapshot | null } = { current: null };
let completionRegistered = false;

function registerSQLCompletion() {
  if (completionRegistered) return;
  completionRegistered = true;
  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['.', ' '],
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const suggestions: monaco.languages.CompletionItem[] = SQL_KEYWORDS.map((k) => ({
        label: k,
        kind: monaco.languages.CompletionItemKind.Keyword,
        insertText: k,
        range,
      }));
      const snap = schemaRef.current;
      snap?.tables.forEach((t) => {
        suggestions.push({
          label: t.name,
          kind: monaco.languages.CompletionItemKind.Struct,
          detail: `table · ${t.rowCount} rows`,
          insertText: t.name,
          range,
        });
        t.columns.forEach((c) =>
          suggestions.push({
            label: `${t.name}.${c.name}`,
            kind: monaco.languages.CompletionItemKind.Field,
            detail: c.type,
            insertText: c.name,
            filterText: `${c.name} ${t.name}.${c.name}`,
            range,
          })
        );
      });
      snap?.views.forEach((v) =>
        suggestions.push({ label: v.name, kind: monaco.languages.CompletionItemKind.Interface, detail: 'view', insertText: v.name, range })
      );
      snap?.functions.forEach((f) =>
        suggestions.push({ label: f.name, kind: monaco.languages.CompletionItemKind.Function, detail: 'function', insertText: `${f.name}()`, range })
      );
      return { suggestions };
    },
  });
}

/** Lightweight SQL formatter: uppercases keywords and breaks major clauses onto new lines. */
export function formatSQL(sql: string): string {
  const clauses = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'JOIN', 'VALUES', 'SET', 'UNION ALL'];
  let out = sql.replace(/\s+/g, ' ').trim();
  const inline = ['AND', 'OR', 'ON', 'AS', 'ASC', 'DESC', 'IN', 'LIKE', 'NOT', 'NULL', 'IS', 'DISTINCT', 'COUNT', 'INSERT INTO', 'UPDATE', 'DELETE'];
  [...clauses, ...inline].forEach((k) => {
    out = out.replace(new RegExp(`\\b${k.replace(' ', '\\s+')}\\b`, 'gi'), k);
  });
  clauses.forEach((k) => {
    out = out.replace(new RegExp(`\\s+${k.replace(' ', '\\s+')}\\b`, 'g'), `\n${k}`);
  });
  out = out.replace(/\s+(AND|OR)\s+/g, '\n  $1 ');
  out = out.replace(/,\s*/g, ',\n  ').replace(/^SELECT\s+/m, 'SELECT\n  ');
  return out.endsWith(';') ? out : `${out};`;
}

interface QueryTab {
  id: string;
  title: string;
  sql: string;
  result: DBQueryResult | null;
  error: string | null;
  running: boolean;
}

let tabSeq = 1;
const newTab = (sql = 'SELECT 1;'): QueryTab => ({
  id: `q${tabSeq}`,
  title: `Query ${tabSeq++}`,
  sql,
  result: null,
  error: null,
  running: false,
});

export function QueryStudioPanel({ pendingSQL, onConsumePending, dark }: { pendingSQL: string | null; onConsumePending: () => void; dark: boolean }) {
  const { profile, db, schema, requestMFA, refreshSchema } = useDB();
  const [tabs, setTabs] = useState<QueryTab[]>(() => [newTab(`SELECT *\nFROM ${schema?.tables[0]?.name || 'table_name'}\nLIMIT 50;`)]);
  const [active, setActive] = useState(tabs[0].id);
  const [sidebar, setSidebar] = useState<'history' | 'saved'>('saved');
  const [queries, setQueries] = useState<DBSavedQuery[]>([]);
  const [qFilter, setQFilter] = useState('');
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const runRef = useRef<(explain: boolean) => void>(() => undefined);

  schemaRef.current = schema;
  const tab = tabs.find((t) => t.id === active) || tabs[0];

  const patchTab = (id: string, patch: Partial<QueryTab>) => setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const loadQueries = async () => {
    try {
      setQueries(await api.dbQueries(profile.id));
    } catch {
      setQueries([]);
    }
  };

  useEffect(() => {
    void loadQueries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  useEffect(() => {
    if (pendingSQL) {
      const t = newTab(pendingSQL);
      setTabs((prev) => [...prev, t]);
      setActive(t.id);
      onConsumePending();
    }
  }, [pendingSQL, onConsumePending]);

  const run = async (explain: boolean) => {
    const current = tabs.find((t) => t.id === active);
    if (!current) return;
    const selection = editorRef.current?.getModel()?.getValueInRange(editorRef.current.getSelection()!) || '';
    const sql = (selection.trim() || current.sql).trim();
    if (!sql) return;
    patchTab(current.id, { running: true, error: null });
    const exec = async (mfa = '') => api.dbQuery(profile.id, db, sql, explain, mfa);
    try {
      let res: DBQueryResult;
      try {
        res = await exec();
      } catch (e) {
        if (!errMsg(e).includes('MFA')) throw e;
        const code = await requestMFA();
        if (!code) throw new Error('MFA verification cancelled');
        res = await exec(code);
      }
      patchTab(current.id, { result: res, running: false });
      notify(`${explain ? 'Execution plan' : 'Query'} completed in ${res.durationMs} ms`, 'success');
      void loadQueries();
      if (/^\s*(CREATE|DROP|ALTER|INSERT|UPDATE|DELETE)/i.test(sql)) void refreshSchema();
    } catch (e) {
      patchTab(current.id, { error: errMsg(e), running: false });
      notify(`Query failed: ${errMsg(e)}`, 'error');
    }
  };
  runRef.current = (explain) => void run(explain);

  const onMount: OnMount = (editor) => {
    editorRef.current = editor;
    registerSQLCompletion();
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current(false));
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyE, () => runRef.current(true));
  };

  const saveQuery = async () => {
    const name = window.prompt('Save query as:', tab.title);
    if (!name) return;
    try {
      await api.dbSaveQuery({ name, profileId: profile.id, database: db, sql: tab.sql });
      patchTab(tab.id, { title: name });
      notify(`Saved query "${name}"`, 'success');
      setSidebar('saved');
      void loadQueries();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (!next.length) next.push(newTab());
      if (id === active) setActive(next[next.length - 1].id);
      return next;
    });
  };

  const fl = qFilter.trim().toLowerCase();
  const listed = queries.filter(
    (q) => (sidebar === 'saved' ? q.isSaved : !q.isSaved) && (!fl || q.name.toLowerCase().includes(fl) || q.sql.toLowerCase().includes(fl))
  );

  return (
    <div className="flex h-full min-h-0">
      <div className="flex-1 flex flex-col min-w-0">
        {/* Tabs */}
        <div className="flex items-center gap-0.5 px-1 pt-1 bg-[var(--db-panel)] border-b border-[var(--db-border)] overflow-x-auto" role="tablist">
          {tabs.map((t) => (
            <div
              key={t.id}
              role="tab"
              aria-selected={t.id === active}
              className={`group flex items-center gap-1 px-2.5 py-1 rounded-t text-[11px] cursor-pointer border border-b-0 ${
                t.id === active ? 'bg-[var(--db-bg)] border-[var(--db-border)] text-[var(--db-text)]' : 'border-transparent text-[var(--db-muted)] hover:text-[var(--db-text)]'
              }`}
              onClick={() => setActive(t.id)}
            >
              {t.title}
              <button
                aria-label={`Close ${t.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(t.id);
                }}
                className="opacity-50 hover:opacity-100"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          <button
            aria-label="New query tab"
            onClick={() => {
              const t = newTab();
              setTabs((p) => [...p, t]);
              setActive(t.id);
            }}
            className="p-1 text-[var(--db-muted)] hover:text-[var(--db-accent)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex items-center gap-1.5 px-2 py-1.5 bg-[var(--db-panel)] border-b border-[var(--db-border)]">
          <Btn variant="primary" onClick={() => void run(false)} disabled={tab.running} title="Run (Ctrl+Enter)">
            <Play className="w-3.5 h-3.5" /> Run
          </Btn>
          <Btn onClick={() => void run(true)} disabled={tab.running} title="Execution plan (Ctrl+Shift+E)">
            <FileSearch className="w-3.5 h-3.5" /> Explain
          </Btn>
          <Btn onClick={() => patchTab(tab.id, { sql: formatSQL(tab.sql) })} title="Format SQL">
            <AlignLeft className="w-3.5 h-3.5" /> Format
          </Btn>
          <Btn onClick={() => void saveQuery()}>
            <Save className="w-3.5 h-3.5" /> Save
          </Btn>
          <span className="ml-auto text-[10px] text-[var(--db-muted)] font-mono">
            {profile.engine} · {db} · Ctrl+Enter run · Ctrl+Space autocomplete
          </span>
        </div>

        {/* Editor */}
        <div className="h-[42%] min-h-[140px] border-b border-[var(--db-border)]">
          <Editor
            key={tab.id}
            language="sql"
            theme={dark ? 'vs-dark' : 'vs'}
            value={tab.sql}
            onChange={(v) => patchTab(tab.id, { sql: v || '' })}
            onMount={onMount}
            options={{ fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on', automaticLayout: true, tabSize: 2 }}
          />
        </div>

        {/* Results */}
        <div className="flex-1 min-h-0 flex flex-col bg-[var(--db-bg)]">
          {tab.error ? (
            <div className="m-3 p-3 rounded border border-rose-500/40 bg-rose-500/10 text-rose-500 text-[12px] font-mono whitespace-pre-wrap">{tab.error}</div>
          ) : !tab.result ? (
            <Empty>Run a query to see results, execution plan and performance analysis.</Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 px-3 py-1.5 text-[11px] border-b border-[var(--db-border)] text-[var(--db-muted)]">
                <span className="text-emerald-500 font-semibold">✓ {tab.result.durationMs} ms</span>
                <span>{tab.result.rows?.length ?? 0} row(s) returned</span>
                <span>{tab.result.rowsAffected} affected</span>
                <span className="ml-auto">{new Date(tab.result.executedAt).toLocaleTimeString()}</span>
              </div>
              {(tab.result.explainPlan?.length || tab.result.performanceNotes?.length) && (
                <div className="px-3 py-2 border-b border-[var(--db-border)] text-[11px] space-y-1">
                  {tab.result.explainPlan?.map((p, i) => (
                    <div key={i} className="font-mono text-sky-500">
                      ▸ {p}
                    </div>
                  ))}
                  {tab.result.performanceNotes?.map((n, i) => (
                    <div key={i} className="text-amber-500">
                      ⚡ {n}
                    </div>
                  ))}
                </div>
              )}
              <div className="flex-1 min-h-0">
                <ResultTable columns={tab.result.columns || []} rows={tab.result.rows || []} />
              </div>
            </>
          )}
        </div>
      </div>

      {/* History / Saved */}
      <aside className="w-60 shrink-0 border-l border-[var(--db-border)] bg-[var(--db-panel)] flex flex-col">
        <div className="flex border-b border-[var(--db-border)]">
          {(['saved', 'history'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setSidebar(s)}
              className={`flex-1 py-1.5 text-[11px] flex items-center justify-center gap-1 ${
                sidebar === s ? 'text-[var(--db-accent)] border-b-2 border-[var(--db-accent)]' : 'text-[var(--db-muted)]'
              }`}
            >
              {s === 'saved' ? <Star className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
              {s === 'saved' ? 'Saved' : 'History'}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-auto">
          {!listed.length && <Empty>{sidebar === 'saved' ? 'No saved queries yet.' : 'No history yet.'}</Empty>}
          {listed.map((q) => (
            <div key={q.id} className="group px-2.5 py-2 border-b border-[var(--db-border)] hover:bg-[var(--db-hover)] cursor-pointer" onClick={() => patchTab(tab.id, { sql: q.sql })}>
              <div className="flex items-center gap-1 text-[11px] font-medium">
                {q.isSaved && <Bookmark className="w-3 h-3 text-amber-500 shrink-0" />}
                <span className="truncate">{q.name}</span>
                <button
                  aria-label={`Delete ${q.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void api.dbDeleteQuery(q.id).then(loadQueries);
                  }}
                  className="ml-auto opacity-0 group-hover:opacity-100 text-rose-500"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              <div className="text-[10px] text-[var(--db-muted)] font-mono truncate">{q.sql.replace(/\s+/g, ' ')}</div>
              <div className="text-[9px] text-[var(--db-muted)]">
                {q.database} {q.durationMs ? `· ${q.durationMs}ms` : ''} · {new Date(q.createdAt).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
        <div className="p-2 border-t border-[var(--db-border)]">
          <input placeholder="Filter queries…" value={qFilter} className={inputCls} aria-label="Filter queries" onChange={(e) => setQFilter(e.target.value)} />
        </div>
      </aside>
    </div>
  );
}
