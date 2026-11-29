import { useEffect, useState } from 'react';
import { Play, RotateCw, Square, RefreshCw, TerminalSquare } from 'lucide-react';
import { api } from '../api';
import type { ContainerInfo, ServiceUnit } from '../types';

export function ServicesApp({ serverId }: { serverId: string }) {
  const [services, setServices] = useState<ServiceUnit[]>([]);
  const [filter, setFilter] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const load = async () => {
    try {
      const list = await api.listServices(serverId);
      setServices(list || []);
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const act = async (unit: string, action: string) => {
    try {
      await api.controlService(serverId, unit, action);
      setStatusMsg(`${action} ${unit}: ok`);
      void load();
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const filtered = services.filter((s) => s.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 p-2.5 border-b border-slate-800 bg-slate-900/60">
        <input
          placeholder="Filter systemd units..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button onClick={() => void load()} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      {statusMsg && <div className="px-3 py-1 bg-amber-500/10 text-amber-300 border-b border-amber-500/20">{statusMsg}</div>}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {filtered.map((s) => (
          <div key={s.name} className="flex items-center justify-between px-3 py-2 hover:bg-slate-800/40">
            <div className="min-w-0 pr-3">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${s.active === 'active' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                <span className="font-mono font-medium text-slate-100">{s.name}</span>
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">{s.sub}</span>
              </div>
              <div className="text-slate-400 truncate mt-0.5">{s.description}</div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button onClick={() => void act(s.name, 'start')} className="p-1.5 rounded hover:bg-emerald-500/20 text-emerald-400" title="Start">
                <Play className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void act(s.name, 'restart')} className="p-1.5 rounded hover:bg-amber-500/20 text-amber-400" title="Restart">
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void act(s.name, 'stop')} className="p-1.5 rounded hover:bg-rose-500/20 text-rose-400" title="Stop">
                <Square className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DockerApp({ serverId }: { serverId: string }) {
  const [containers, setContainers] = useState<ContainerInfo[]>([]);
  const [logs, setLogs] = useState('');
  const [activeName, setActiveName] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    try {
      const list = await api.listDocker(serverId);
      setContainers(list || []);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const act = async (c: ContainerInfo, action: string) => {
    try {
      const res = await api.controlDocker(serverId, c.id, action);
      if (action === 'logs') {
        setActiveName(c.name);
        setLogs(res.stdout || res.stderr || '(no logs)');
      } else {
        void load();
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <span className="font-medium text-slate-300">{containers.length} containers</span>
        <button onClick={() => void load()} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      {err && <div className="px-3 py-1 bg-rose-500/10 text-rose-300 border-b border-rose-500/20">{err}</div>}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {containers.map((c) => (
          <div key={c.id} className="flex items-center justify-between px-3 py-2.5 hover:bg-slate-800/40">
            <div className="min-w-0 pr-3">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${c.status.startsWith('Up') ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                <span className="font-mono font-semibold text-slate-100">{c.name}</span>
                <span className="text-slate-400 font-mono">{c.image}</span>
              </div>
              <div className="text-slate-400 mt-0.5 font-mono">{c.status} {c.ports && `• ${c.ports}`}</div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button onClick={() => void act(c, 'start')} className="p-1.5 rounded hover:bg-emerald-500/20 text-emerald-400" title="Start">
                <Play className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void act(c, 'restart')} className="p-1.5 rounded hover:bg-amber-500/20 text-amber-400" title="Restart">
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void act(c, 'stop')} className="p-1.5 rounded hover:bg-rose-500/20 text-rose-400" title="Stop">
                <Square className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void act(c, 'logs')} className="p-1.5 rounded hover:bg-sky-500/20 text-sky-400" title="Logs">
                <TerminalSquare className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {logs && (
        <div className="h-40 border-t border-slate-800 bg-slate-950 flex flex-col">
          <div className="flex items-center justify-between px-3 py-1 bg-slate-900 text-slate-300">
            <span className="font-mono">Logs: {activeName}</span>
            <button onClick={() => setLogs('')} className="text-slate-400 hover:text-white">Close</button>
          </div>
          <pre className="flex-1 p-2.5 overflow-auto font-mono text-[11px] text-slate-300">{logs}</pre>
        </div>
      )}
    </div>
  );
}
