import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, RefreshCw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { api } from '../api';
import { pushNotification } from '../components/NotificationCenter';
import type { LogErrorReport, NginxSite } from '../types';

export function LogsApp({ serverId }: { serverId: string }) {
  const [unit, setUnit] = useState('');
  const [logs, setLogs] = useState('');
  const [search, setSearch] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [errorReport, setErrorReport] = useState<LogErrorReport | null>(null);

  const load = async () => {
    try {
      const [res, rep] = await Promise.all([
        api.getLogs(serverId, unit.trim(), 150),
        api.checkLogErrors(serverId, unit.trim(), 150).catch(() => null),
      ]);
      setLogs(res.logs || '');
      if (rep) setErrorReport(rep);
    } catch (e) {
      setLogs((e as Error).message);
    }
  };

  const scanErrors = async () => {
    try {
      const rep = await api.checkLogErrors(serverId, unit.trim(), 200);
      setErrorReport(rep);
      const totalIssues = rep.criticalCount + rep.errorCount;
      pushNotification({
        title: totalIssues > 0 ? 'System Log Errors Detected' : 'System Logs Healthy',
        message:
          totalIssues > 0
            ? `Found ${rep.criticalCount} critical, ${rep.errorCount} error, and ${rep.warningCount} warning entries across ${rep.totalScanned} lines.`
            : `Scanned ${rep.totalScanned} log lines — no critical or error entries found (${rep.warningCount} warnings).`,
        level: rep.criticalCount > 0 || rep.errorCount > 0 ? 'error' : rep.warningCount > 0 ? 'warning' : 'success',
        category: 'system',
        sourceApp: 'System Logs',
      });
    } catch (e) {
      pushNotification({ title: 'Log Scan Failed', message: (e as Error).message, level: 'error', category: 'system', sourceApp: 'System Logs' });
    }
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const classifyLine = (line: string): 'critical' | 'error' | 'warning' | 'normal' => {
    const low = line.toLowerCase();
    if (/panic|fatal|emerg|crit|oom-killer|segfault/.test(low)) return 'critical';
    if (/error|\berr\b|failed|exception|connection refused/.test(low)) return 'error';
    if (/warn|timeout|denied/.test(low)) return 'warning';
    return 'normal';
  };

  const lines = logs
    .split('\n')
    .filter((l) => !search || l.toLowerCase().includes(search.toLowerCase()))
    .filter((l) => !errorsOnly || classifyLine(l) !== 'normal');

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex flex-wrap items-center gap-2 p-2.5 border-b border-slate-800 bg-slate-900/60">
        <input
          placeholder="Unit (e.g. nginx.service)"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          className="w-44 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <input
          placeholder="Filter log lines..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1 min-w-[140px] bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
          Errors Only
        </label>
        <button onClick={() => void scanErrors()} className="px-2.5 py-1.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-400 font-medium hover:bg-rose-500/25 flex items-center gap-1">
          <ShieldAlert className="w-3.5 h-3.5" /> Check Errors
        </button>
        <button onClick={() => void load()} className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400 flex items-center gap-1">
          <RefreshCw className="w-3.5 h-3.5" /> Fetch
        </button>
      </div>
      {errorReport && (
        <div className="flex items-center gap-3 px-3 py-1.5 border-b border-slate-800/80 bg-[#0b111e] text-[11px] font-mono">
          <span className="text-slate-400">Scanned {errorReport.totalScanned} lines:</span>
          <span className="text-rose-400 flex items-center gap-1"><ShieldAlert className="w-3 h-3" /> {errorReport.criticalCount} critical</span>
          <span className="text-rose-300">{errorReport.errorCount} errors</span>
          <span className="text-amber-400 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> {errorReport.warningCount} warnings</span>
        </div>
      )}
      <div className="flex-1 overflow-auto bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300 space-y-0.5">
        {lines.map((l, idx) => {
          const sev = classifyLine(l);
          const cls =
            sev === 'critical'
              ? 'bg-rose-500/15 text-rose-300 border-l-2 border-rose-500'
              : sev === 'error'
              ? 'bg-rose-500/10 text-rose-400'
              : sev === 'warning'
              ? 'bg-amber-500/10 text-amber-300'
              : 'hover:bg-slate-900/80';
          return (
            <div key={idx} className={`px-1.5 py-0.5 rounded ${cls}`}>{l}</div>
          );
        })}
      </div>
    </div>
  );
}

export function CronApp({ serverId }: { serverId: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const [newLine, setNewLine] = useState('0 * * * * /usr/local/bin/job.sh');
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const res = await api.getCron(serverId);
      setLines(res || []);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const save = async (nextLines: string[]) => {
    try {
      await api.saveCron(serverId, nextLines);
      setLines(nextLines);
      setMsg('Crontab saved');
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 p-2.5 border-b border-slate-800 bg-slate-900/60">
        <input
          value={newLine}
          onChange={(e) => setNewLine(e.target.value)}
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button
          onClick={() => newLine.trim() && void save([...lines, newLine.trim()])}
          className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400 flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" /> Add Job
        </button>
      </div>
      {msg && <div className="px-3 py-1 bg-emerald-500/10 text-emerald-300 border-b border-emerald-500/20">{msg}</div>}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 p-2">
        {lines.map((line, i) => (
          <div key={i} className="flex items-center justify-between px-2.5 py-2 hover:bg-slate-800/40 rounded">
            <code className="font-mono text-slate-200">{line}</code>
            <button
              onClick={() => void save(lines.filter((_, idx) => idx !== i))}
              className="p-1 text-slate-500 hover:text-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function NginxApp({ serverId }: { serverId: string }) {
  const [sites, setSites] = useState<NginxSite[]>([]);
  const [selected, setSelected] = useState<NginxSite | null>(null);
  const [content, setContent] = useState('');
  const [testOut, setTestOut] = useState('');

  const load = async () => {
    try {
      const list = await api.listNginx(serverId);
      setSites(list || []);
    } catch (e) {
      setTestOut((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const openSite = async (site: NginxSite) => {
    setSelected(site);
    const res = await api.readFile(serverId, site.path);
    setContent(res.content);
  };

  const saveSite = async () => {
    if (!selected) return;
    await api.writeFile(serverId, selected.path, content);
    setTestOut(`Saved ${selected.name}`);
  };

  const testConfig = async () => {
    const res = await api.testNginx(serverId);
    setTestOut(res.stdout || res.stderr);
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <span className="text-slate-300 font-medium">/etc/nginx/sites-enabled</span>
        <div className="flex items-center gap-2">
          <button onClick={() => void testConfig()} className="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> nginx -t
          </button>
          {selected && (
            <button onClick={() => void saveSite()} className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400 flex items-center gap-1">
              <Save className="w-3.5 h-3.5" /> Save
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 grid grid-cols-12 min-h-0">
        <div className="col-span-4 border-r border-slate-800 overflow-y-auto divide-y divide-slate-800/50">
          {sites.map((s) => (
            <button
              key={s.path}
              onClick={() => void openSite(s)}
              className={`w-full text-left px-3 py-2.5 font-mono hover:bg-slate-800/50 ${
                selected?.path === s.path ? 'bg-amber-500/10 text-amber-300' : 'text-slate-300'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
        <div className="col-span-8 flex flex-col bg-slate-950">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Select a virtual host configuration..."
            spellCheck={false}
            className="flex-1 p-3 bg-transparent font-mono text-slate-200 focus:outline-none resize-none"
          />
          {testOut && <pre className="p-2.5 border-t border-slate-800 bg-slate-900 text-emerald-300 font-mono text-[11px]">{testOut}</pre>}
        </div>
      </div>
    </div>
  );
}
