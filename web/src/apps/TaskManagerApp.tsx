import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AppWindow,
  ArrowDown,
  ArrowUp,
  Cpu,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Skull,
  Square,
  X,
} from 'lucide-react';
import { api } from '../api';
import { APP_MAP } from '../components/AppRegistry';
import type { OSWindow, ProcessInfo, TaskManagerSnapshot } from '../types';

type TabId = 'processes' | 'performance' | 'windows';
type SortKey = 'pid' | 'user' | 'cpu' | 'mem' | 'rssKb' | 'state' | 'command';

function formatRSS(kb: number): string {
  if (kb >= 1024 * 1024) return `${(kb / (1024 * 1024)).toFixed(2)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb} KB`;
}

function stateBadge(state: string): { label: string; cls: string } {
  const ch = state.charAt(0).toUpperCase();
  switch (ch) {
    case 'R':
      return { label: state, cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' };
    case 'T':
      return { label: state, cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' };
    case 'Z':
      return { label: state, cls: 'bg-rose-500/20 text-rose-300 border-rose-500/30' };
    case 'D':
      return { label: state, cls: 'bg-orange-500/20 text-orange-300 border-orange-500/30' };
    default:
      return { label: state, cls: 'bg-slate-800 text-slate-300 border-slate-700' };
  }
}

function Sparkline({
  values,
  maxVal = 100,
  stroke = '#38bdf8',
  fill = 'rgba(56,189,248,0.14)',
}: {
  values: number[];
  maxVal?: number;
  stroke?: string;
  fill?: string;
}) {
  const w = 280;
  const h = 64;
  const pts = values.length > 1 ? values : [0, values[0] ?? 0];
  const step = w / Math.max(1, pts.length - 1);
  const coords = pts.map((v, i) => {
    const x = i * step;
    const clamped = Math.max(0, Math.min(maxVal, v));
    const y = h - (clamped / Math.max(1, maxVal)) * (h - 6) - 3;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${coords.join(' L ')}`;
  const area = `${line} L ${w},${h} L 0,${h} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-16 overflow-visible">
      <path d={area} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function TaskManagerApp({
  serverId,
  windows,
  focusedId,
  onFocusWindow,
  onCloseWindow,
}: {
  serverId: string | null;
  windows: OSWindow[];
  focusedId: string | null;
  onFocusWindow: (win: OSWindow) => void;
  onCloseWindow: (winId: string) => void;
}) {
  const [tab, setTab] = useState<TabId>(serverId ? 'processes' : 'windows');
  const [snap, setSnap] = useState<TaskManagerSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'R' | 'S' | 'T' | 'Z'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('cpu');
  const [sortAsc, setSortAsc] = useState(false);
  const [intervalMs, setIntervalMs] = useState<number>(2000);
  const [selectedPid, setSelectedPid] = useState<number | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ pid: number; signal: 'TERM' | 'KILL' } | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);

  const load = async (silent = false) => {
    if (!serverId) return;
    if (!silent) setLoading(true);
    try {
      const data = await api.getTaskManager(serverId);
      setSnap(data);
      setErr('');
      const cores = Math.max(1, parseFloat(data.overview.cpuCores || '1') || 1);
      const load1 = parseFloat(data.load1 || '0') || 0;
      const cpuPct = Math.min(100, (load1 / cores) * 100);
      const memTotal = parseFloat(data.overview.memTotal || '0') || 0;
      const memUsed = parseFloat(data.overview.memUsed || '0') || 0;
      const memPct = memTotal > 0 ? (memUsed / memTotal) * 100 : 0;
      setCpuHistory((prev) => [...prev.slice(-29), Number(cpuPct.toFixed(1))]);
      setMemHistory((prev) => [...prev.slice(-29), Number(memPct.toFixed(1))]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    setCpuHistory([]);
    setMemHistory([]);
    setSelectedPid(null);
    setConfirmAction(null);
    if (serverId) {
      void load(false);
    } else {
      setSnap(null);
      setTab('windows');
    }
  }, [serverId]);

  useEffect(() => {
    if (!serverId || intervalMs <= 0 || tab === 'windows') return;
    const t = window.setInterval(() => {
      void load(true);
    }, intervalMs);
    return () => window.clearInterval(t);
  }, [serverId, intervalMs, tab]);

  const sendSignal = async (pid: number, signal: string) => {
    if (!serverId) return;
    try {
      await api.signalProcess(serverId, pid, signal);
      setStatusMsg(`Sent SIG${signal} to PID ${pid}`);
      setConfirmAction(null);
      void load(true);
    } catch (e) {
      setErr((e as Error).message);
      setConfirmAction(null);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(key === 'pid' || key === 'user' || key === 'command');
    }
  };

  const filteredProcesses = useMemo(() => {
    const list = snap?.processes ?? [];
    const q = query.trim().toLowerCase();
    const out = list.filter((p) => {
      if (stateFilter !== 'all') {
        const ch = p.state.charAt(0).toUpperCase();
        if (stateFilter === 'S' && ch !== 'S' && ch !== 'I') return false;
        if (stateFilter !== 'S' && ch !== stateFilter) return false;
      }
      if (!q) return true;
      return (
        String(p.pid).includes(q) ||
        p.user.toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q) ||
        p.args.toLowerCase().includes(q)
      );
    });
    out.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'pid':
          cmp = a.pid - b.pid;
          break;
        case 'user':
          cmp = a.user.localeCompare(b.user);
          break;
        case 'cpu':
          cmp = a.cpu - b.cpu;
          break;
        case 'mem':
          cmp = a.mem - b.mem;
          break;
        case 'rssKb':
          cmp = a.rssKb - b.rssKb;
          break;
        case 'state':
          cmp = a.state.localeCompare(b.state);
          break;
        case 'command':
          cmp = a.command.localeCompare(b.command);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return out;
  }, [snap, query, stateFilter, sortKey, sortAsc]);

  const selectedProc: ProcessInfo | null = useMemo(
    () => (snap?.processes ?? []).find((p) => p.pid === selectedPid) ?? null,
    [snap, selectedPid]
  );

  const memTotal = parseFloat(snap?.overview.memTotal || '0') || 0;
  const memUsed = parseFloat(snap?.overview.memUsed || '0') || 0;
  const memPct = memTotal > 0 ? Math.min(100, Math.round((memUsed / memTotal) * 100)) : 0;
  const swapTotal = parseFloat(snap?.swapTotal || '0') || 0;
  const swapUsed = parseFloat(snap?.swapUsed || '0') || 0;
  const swapPct = swapTotal > 0 ? Math.min(100, Math.round((swapUsed / swapTotal) * 100)) : 0;

  const SortHeader = ({ label, k, align = 'left' }: { label: string; k: SortKey; align?: 'left' | 'right' }) => (
    <th
      onClick={() => toggleSort(k)}
      className={`px-2.5 py-2 cursor-pointer select-none hover:text-slate-200 transition ${
        align === 'right' ? 'text-right' : 'text-left'
      }`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sortKey === k && (sortAsc ? <ArrowUp className="w-3 h-3 text-lime-400" /> : <ArrowDown className="w-3 h-3 text-lime-400" />)}
      </span>
    </th>
  );

  return (
    <div className="flex flex-col h-full text-xs bg-slate-950/60">
      {/* Top Tabs & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-slate-900/80">
        <div className="flex items-center gap-1 bg-slate-950/90 border border-slate-800 rounded-lg p-0.5">
          <button
            onClick={() => setTab('processes')}
            disabled={!serverId}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'processes'
                ? 'bg-[#367bf0] text-white'
                : 'text-slate-400 hover:text-slate-200 disabled:opacity-40'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Processes {snap ? `(${snap.total})` : ''}
          </button>
          <button
            onClick={() => setTab('performance')}
            disabled={!serverId}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'performance'
                ? 'bg-[#367bf0] text-white'
                : 'text-slate-400 hover:text-slate-200 disabled:opacity-40'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            Performance
          </button>
          <button
            onClick={() => setTab('windows')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'windows' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <AppWindow className="w-3.5 h-3.5" />
            Zuno Windows ({windows.length})
          </button>
        </div>

        {serverId && tab !== 'windows' && (
          <div className="flex items-center gap-2">
            <select
              aria-label="Auto refresh interval"
              value={intervalMs}
              onChange={(e) => setIntervalMs(Number(e.target.value))}
              className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-300 focus:outline-none focus:border-[#367bf0]"
            >
              <option value={2000}>Auto: 2s</option>
              <option value={5000}>Auto: 5s</option>
              <option value={0}>Paused</option>
            </select>
            <button
              onClick={() => void load(false)}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              title="Refresh now"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
      </div>

      {/* Resource Summary Strip */}
      {serverId && snap && tab !== 'windows' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-3 py-2 border-b border-slate-800/80 bg-slate-900/40">
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Load Average ({snap.overview.cpuCores || '?'} cores)</div>
            <div className="font-mono text-slate-100 font-semibold mt-0.5">
              {snap.load1 || '0.00'} <span className="text-slate-500">/</span> {snap.load5 || '0.00'} <span className="text-slate-500">/</span> {snap.load15 || '0.00'}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
              <span>Memory</span>
              <span className="font-mono text-sky-300">{memPct}%</span>
            </div>
            <div className="font-mono text-slate-100 text-[11px] mt-0.5">
              {snap.overview.memUsed || '0'} / {snap.overview.memTotal || '0'} MB
            </div>
            <div className="h-1 rounded-full bg-slate-800 mt-1 overflow-hidden">
              <div className="h-full bg-sky-400 transition-all" style={{ width: `${memPct}%` }} />
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
              <span>Swap</span>
              <span className="font-mono text-violet-300">{swapPct}%</span>
            </div>
            <div className="font-mono text-slate-100 text-[11px] mt-0.5">
              {snap.swapUsed || '0'} / {snap.swapTotal || '0'} MB
            </div>
            <div className="h-1 rounded-full bg-slate-800 mt-1 overflow-hidden">
              <div className="h-full bg-violet-400 transition-all" style={{ width: `${swapPct}%` }} />
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Process States</div>
            <div className="flex items-center gap-2 font-mono text-[11px] mt-0.5">
              <span className="text-emerald-300">{snap.running} R</span>
              <span className="text-slate-300">{snap.sleeping} S</span>
              <span className="text-amber-300">{snap.stopped} T</span>
              <span className="text-rose-300">{snap.zombie} Z</span>
            </div>
          </div>
        </div>
      )}

      {err && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-rose-500/10 text-rose-300 border-b border-rose-500/20">
          <span>{err}</span>
          <button onClick={() => setErr('')} className="hover:text-white"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {statusMsg && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-emerald-500/10 text-emerald-300 border-b border-emerald-500/20">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg('')} className="hover:text-white"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* TAB 1: PROCESSES */}
      {tab === 'processes' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-800/80 bg-slate-900/40">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by PID, user, command, or arguments..."
                className="w-full bg-slate-950 border border-slate-800 rounded pl-8 pr-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-[#367bf0]"
              />
            </div>
            <select
              aria-label="Filter by process state"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value as typeof stateFilter)}
              className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-[#367bf0]"
            >
              <option value="all">All States</option>
              <option value="R">Running (R)</option>
              <option value="S">Sleeping (S)</option>
              <option value="T">Stopped (T)</option>
              <option value="Z">Zombie (Z)</option>
            </select>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-left font-mono border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-900 text-slate-400 border-b border-slate-800 text-[11px]">
                <tr>
                  <SortHeader label="PID" k="pid" align="right" />
                  <SortHeader label="User" k="user" />
                  <SortHeader label="CPU %" k="cpu" align="right" />
                  <SortHeader label="MEM %" k="mem" align="right" />
                  <SortHeader label="RSS" k="rssKb" align="right" />
                  <SortHeader label="State" k="state" />
                  <th className="px-2.5 py-2">Time</th>
                  <SortHeader label="Command" k="command" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {filteredProcesses.map((p) => {
                  const badge = stateBadge(p.state);
                  const isSel = selectedPid === p.pid;
                  return (
                    <tr
                      key={p.pid}
                      onClick={() => {
                        setSelectedPid(p.pid);
                        setConfirmAction(null);
                      }}
                      className={`cursor-pointer transition ${
                        isSel ? 'bg-[#367bf0]/20' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-2.5 py-1.5 text-right text-slate-300">{p.pid}</td>
                      <td className="px-2.5 py-1.5 text-sky-300 truncate max-w-[100px]">{p.user}</td>
                      <td className="px-2.5 py-1.5 text-right">
                        <span className={p.cpu >= 15 ? 'text-rose-300 font-semibold' : p.cpu >= 5 ? 'text-amber-300' : 'text-slate-200'}>
                          {p.cpu.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-200">{p.mem.toFixed(1)}%</td>
                      <td className="px-2.5 py-1.5 text-right text-slate-400">{formatRSS(p.rssKb)}</td>
                      <td className="px-2.5 py-1.5">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${badge.cls}`}>{badge.label}</span>
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-400 whitespace-nowrap">{p.elapsed}</td>
                      <td className="px-2.5 py-1.5 text-slate-100 truncate max-w-[260px]" title={p.args}>
                        {p.command}
                      </td>
                    </tr>
                  );
                })}
                {filteredProcesses.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500 font-sans">
                      {loading ? 'Loading processes...' : 'No matching processes found.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Selected Process Action Bar */}
          {selectedProc && (
            <div className="border-t border-slate-800 bg-slate-900/95 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-lime-300">PID {selectedProc.pid}</span>
                  <span className="text-slate-400">PPID {selectedProc.ppid}</span>
                  <span className="text-sky-300">{selectedProc.user}</span>
                  <span className="text-slate-200 font-medium">{selectedProc.command}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5" title={selectedProc.args}>
                  {selectedProc.args}
                </div>
              </div>

              {selectedProc.pid <= 1 ? (
                <span className="px-2.5 py-1 rounded bg-slate-800 text-slate-400 text-[11px]">
                  Protected init process (PID 1)
                </span>
              ) : confirmAction && confirmAction.pid === selectedProc.pid ? (
                <div className="flex items-center gap-1.5 bg-rose-500/15 border border-rose-500/40 rounded-lg px-2.5 py-1">
                  <span className="text-rose-200 font-medium">
                    Confirm SIG{confirmAction.signal} on PID {selectedProc.pid}?
                  </span>
                  <button
                    onClick={() => void sendSignal(selectedProc.pid, confirmAction.signal)}
                    className="px-2 py-0.5 rounded bg-rose-500 text-white font-semibold hover:bg-rose-400"
                  >
                    Yes
                  </button>
                  <button
                    onClick={() => setConfirmAction(null)}
                    className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => void sendSignal(selectedProc.pid, 'HUP')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300"
                    title="Send SIGHUP (reload)"
                  >
                    <RotateCw className="w-3 h-3" /> HUP
                  </button>
                  {selectedProc.state.startsWith('T') ? (
                    <button
                      onClick={() => void sendSignal(selectedProc.pid, 'CONT')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300"
                      title="Send SIGCONT (resume)"
                    >
                      <Play className="w-3 h-3" /> Resume
                    </button>
                  ) : (
                    <button
                      onClick={() => void sendSignal(selectedProc.pid, 'STOP')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300"
                      title="Send SIGSTOP (pause)"
                    >
                      <Pause className="w-3 h-3" /> Pause
                    </button>
                  )}
                  <button
                    onClick={() => setConfirmAction({ pid: selectedProc.pid, signal: 'TERM' })}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-orange-500/20 hover:bg-orange-500/30 text-orange-300"
                    title="Send SIGTERM (graceful terminate)"
                  >
                    <Square className="w-3 h-3" /> End Task
                  </button>
                  <button
                    onClick={() => setConfirmAction({ pid: selectedProc.pid, signal: 'KILL' })}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300"
                    title="Send SIGKILL (force kill)"
                  >
                    <Skull className="w-3 h-3" /> Force Kill
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PERFORMANCE */}
      {tab === 'performance' && snap && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2 font-medium text-slate-200">
                  <Cpu className="w-4 h-4 text-lime-400" /> CPU Load Trend
                </div>
                <span className="font-mono text-lime-300">{cpuHistory[cpuHistory.length - 1] ?? 0}%</span>
              </div>
              <Sparkline values={cpuHistory} maxVal={100} stroke="#a3e635" fill="rgba(163,230,53,0.14)" />
              <div className="mt-2 text-[11px] text-slate-400 flex justify-between font-mono">
                <span>Cores: {snap.overview.cpuCores || '—'}</span>
                <span>Load: {snap.overview.load || '—'}</span>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2 font-medium text-slate-200">
                  <HardDrive className="w-4 h-4 text-sky-400" /> Memory Usage Trend
                </div>
                <span className="font-mono text-sky-300">{memPct}%</span>
              </div>
              <Sparkline values={memHistory} maxVal={100} stroke="#38bdf8" fill="rgba(56,189,248,0.14)" />
              <div className="mt-2 text-[11px] text-slate-400 flex justify-between font-mono">
                <span>RAM: {snap.overview.memUsed} / {snap.overview.memTotal} MB</span>
                <span>Swap: {snap.swapUsed || '0'} / {snap.swapTotal || '0'} MB</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 grid grid-cols-2 sm:grid-cols-3 gap-3 text-[11px]">
            <div>
              <div className="text-slate-500">Hostname</div>
              <div className="font-mono text-slate-200 mt-0.5">{snap.overview.hostname || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Operating System</div>
              <div className="font-mono text-slate-200 mt-0.5">{snap.overview.os || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Kernel</div>
              <div className="font-mono text-slate-200 mt-0.5">{snap.overview.kernel || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Uptime</div>
              <div className="font-mono text-slate-200 mt-0.5">{snap.overview.uptime || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">IP Address</div>
              <div className="font-mono text-slate-200 mt-0.5">{snap.overview.ip || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Root Disk</div>
              <div className="font-mono text-slate-200 mt-0.5">
                {snap.overview.diskUsed || '—'} / {snap.overview.diskTotal || '—'} ({snap.overview.diskPct || '—'})
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ZUNO WINDOWS */}
      {tab === 'windows' && (
        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
          {windows.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No open desktop windows.</div>
          ) : (
            windows.map((w) => {
              const meta = APP_MAP[w.appId];
              const Icon = meta.icon;
              const status = w.id === focusedId ? 'Focused' : w.minimized ? 'Minimized' : w.maximized ? 'Maximized' : 'Active';
              return (
                <div key={w.id} className="flex items-center justify-between px-3 py-2.5 hover:bg-slate-800/40">
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${meta.color}`} />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-100 truncate">{w.title}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        Workspace {w.workspace} • {Math.round(w.width)}×{Math.round(w.height)} • {status}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => onFocusWindow(w)}
                      className="px-2.5 py-1 rounded bg-[#367bf0]/20 hover:bg-[#367bf0]/30 text-[#6ea8fe]"
                    >
                      Focus
                    </button>
                    <button
                      onClick={() => onCloseWindow(w.id)}
                      className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300"
                    >
                      End Window
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
