import { useCallback, useEffect, useState } from 'react';
import { Bot, Play, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../../api';
import type { DBAIResponse, DBAuditEntry } from '../../types';
import { Btn, Empty, errMsg, inputCls, notify, useDB } from './shared';

const AI_TASKS = [
  { id: 'nl2sql', label: 'Natural Language → SQL', placeholder: 'e.g. Join servers and users to list fleet owners' },
  { id: 'explain', label: 'Explain SQL Query', placeholder: 'Paste SQL below to explain step-by-step execution' },
  { id: 'optimize', label: 'Optimize Slow Query', placeholder: 'Paste slow SQL below for rewrite & tuning tips' },
  { id: 'create_table', label: 'Generate Table Structure', placeholder: 'e.g. Create table for audit_webhooks' },
  { id: 'suggest_indexes', label: 'Suggest Indexes', placeholder: 'Analyzes active schema FKs & filter columns' },
  { id: 'troubleshoot', label: 'Troubleshoot Database', placeholder: 'Describe error, lock contention, or TLS issue…' },
];

export function AIAuditPanel() {
  const { profile, db, openInQueryStudio } = useDB();
  const [task, setTask] = useState('nl2sql');
  const [prompt, setPrompt] = useState('Join servers and users to list fleet owners');
  const [sql, setSQL] = useState('');
  const [resp, setResp] = useState<DBAIResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [audits, setAudits] = useState<DBAuditEntry[]>([]);

  const loadAudit = useCallback(async () => {
    try {
      setAudits(await api.dbAudit(80));
    } catch {
      setAudits([]);
    }
  }, []);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const askAI = async () => {
    setBusy(true);
    try {
      const r = await api.dbAI({ profileId: profile.id, task, database: db, prompt, sql });
      setResp(r);
      void loadAudit();
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeTask = AI_TASKS.find((t) => t.id === task) || AI_TASKS[0];

  return (
    <div className="grid lg:grid-cols-2 gap-3 h-full min-h-0 overflow-auto p-3 bg-[var(--db-bg)]">
      {/* Zuno AI Assistant */}
      <section className="flex flex-col rounded border border-[var(--db-border)] bg-[var(--db-panel)] p-3 space-y-3">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-[var(--db-accent)]" />
          <h3 className="text-[12px] font-semibold">Zuno AI Database Assistant</h3>
          <span className="ml-auto text-[10px] font-mono text-[var(--db-muted)]">
            {profile.engine} · {db}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {AI_TASKS.map((t) => (
            <Btn key={t.id} variant={task === t.id ? 'primary' : 'default'} onClick={() => setTask(t.id)}>
              {t.label}
            </Btn>
          ))}
        </div>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          placeholder={activeTask.placeholder}
          className={inputCls}
          aria-label="AI prompt"
        />

        {(task === 'explain' || task === 'optimize' || task === 'suggest_indexes') && (
          <textarea
            value={sql}
            onChange={(e) => setSQL(e.target.value)}
            rows={4}
            placeholder="SELECT * FROM …"
            className={`${inputCls} font-mono`}
            aria-label="SQL input for AI"
          />
        )}

        <div>
          <Btn variant="primary" disabled={busy} onClick={() => void askAI()}>
            <Sparkles className="w-3.5 h-3.5" /> {busy ? 'Analyzing…' : 'Ask Zuno AI'}
          </Btn>
        </div>

        {resp && (
          <div className="space-y-2 pt-2 border-t border-[var(--db-border)]">
            <div className="text-[12px] whitespace-pre-wrap leading-relaxed">{resp.explanation}</div>
            {resp.sql && (
              <div className="space-y-1.5">
                <pre className="p-2.5 rounded border border-[var(--db-border)] bg-[var(--db-bg)] text-[11px] font-mono whitespace-pre-wrap">
                  {resp.sql}
                </pre>
                <Btn variant="primary" onClick={() => openInQueryStudio(resp.sql!)}>
                  <Play className="w-3.5 h-3.5" /> Open in SQL Query Studio
                </Btn>
              </div>
            )}
            {resp.suggestions && resp.suggestions.length > 0 && (
              <ul className="list-disc pl-4 text-[11px] text-amber-500 space-y-0.5">
                {resp.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Security & Audit Trail */}
      <section className="flex flex-col rounded border border-[var(--db-border)] bg-[var(--db-panel)] p-3 min-h-[360px]">
        <div className="flex items-center gap-2 mb-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          <h3 className="text-[12px] font-semibold">Security RBAC, MFA &amp; Audit Trail</h3>
          <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-[var(--db-panel2)] font-mono">
            Role: {profile.role} · MFA: {profile.mfaRequired ? 'ON' : 'OFF'}
          </span>
          <Btn onClick={() => void loadAudit()}>
            <RefreshCw className="w-3 h-3" />
          </Btn>
        </div>

        <div className="flex-1 overflow-auto">
          {!audits.length ? (
            <Empty>No audit events recorded yet.</Empty>
          ) : (
            <table className="w-full text-[10px] font-mono border-collapse">
              <thead className="sticky top-0 bg-[var(--db-panel2)] text-left text-[var(--db-muted)]">
                <tr>
                  <th className="py-1 px-1.5">Time</th>
                  <th className="py-1 px-1.5">Action</th>
                  <th className="py-1 px-1.5">Target</th>
                  <th className="py-1 px-1.5">Role</th>
                  <th className="py-1 px-1.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {audits.map((a) => (
                  <tr key={a.id} className="border-b border-[var(--db-border)]">
                    <td className="py-1 px-1.5 text-[var(--db-muted)] whitespace-nowrap">{new Date(a.timestamp).toLocaleTimeString()}</td>
                    <td className="py-1 px-1.5 font-semibold">{a.action}</td>
                    <td className="py-1 px-1.5 truncate max-w-[160px]" title={a.target}>
                      {a.target}
                    </td>
                    <td className="py-1 px-1.5">{a.role}</td>
                    <td className="py-1 px-1.5">
                      <span className={a.status === 'success' ? 'text-emerald-500' : 'text-rose-500'}>{a.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
