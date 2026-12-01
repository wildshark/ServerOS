import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Unplug,
} from 'lucide-react';
import { api } from '../api';
import { ServerModal } from '../components/ServerModal';
import type { ServerOverview, ServerProfile } from '../types';

interface Props {
  servers: ServerProfile[];
  activeId: string | null;
  onSelectServer: (id: string) => void;
  onServersChanged: () => Promise<void>;
}

export function AllServersApp({ servers, activeId, onSelectServer, onServersChanged }: Props) {
  const [overviews, setOverviews] = useState<Record<string, ServerOverview>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [modalMode, setModalMode] = useState<{ open: boolean; profile?: ServerProfile }>({ open: false });
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const pollOverviews = useCallback(async () => {
    const connected = servers.filter((s) => s.connected);
    if (connected.length === 0) return;

    const entries = await Promise.all(
      connected.map(async (srv) => {
        try {
          const ov = await api.overview(srv.id);
          return [srv.id, ov] as const;
        } catch {
          return null;
        }
      })
    );

    setOverviews((prev) => {
      const next = { ...prev };
      for (const item of entries) {
        if (item) next[item[0]] = item[1];
      }
      return next;
    });
  }, [servers]);

  useEffect(() => {
    void pollOverviews();
    const timer = setInterval(() => {
      void pollOverviews();
    }, 3000);
    return () => clearInterval(timer);
  }, [pollOverviews]);

  const toggleConnect = async (srv: ServerProfile) => {
    setError('');
    setLoadingMap((p) => ({ ...p, [srv.id]: true }));
    try {
      if (srv.connected) {
        await api.disconnectServer(srv.id);
      } else {
        await api.connectServer(srv.id);
      }
      await onServersChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMap((p) => ({ ...p, [srv.id]: false }));
    }
  };

  const handleDelete = async (id: string) => {
    setError('');
    setLoadingMap((p) => ({ ...p, [id]: true }));
    try {
      await api.deleteServer(id);
      setConfirmDeleteId(null);
      await onServersChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMap((p) => ({ ...p, [id]: false }));
    }
  };

  const parseRamPct = (ov?: ServerOverview) => {
    if (!ov) return 0;
    const used = parseFloat(ov.memUsed || '0');
    const total = parseFloat(ov.memTotal || '0');
    if (!total) return 0;
    return Math.min(100, Math.round((used / total) * 100));
  };

  const parseDiskPct = (ov?: ServerOverview) => {
    if (!ov?.diskPct) return 0;
    return Math.min(100, parseInt(ov.diskPct.replace('%', ''), 10) || 0);
  };

  return (
    <div className="flex flex-col h-full bg-[#070b14] text-xs">
      {/* Header Toolbar */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-[#0b111e]">
        <div className="flex items-center gap-2.5">
          <Server className="w-4 h-4 text-[#367bf0]" />
          <span className="font-semibold text-slate-100 text-sm">All Servers</span>
          <span className="px-2 py-0.5 rounded-full bg-[#367bf0]/15 text-[#6ea8fe] font-mono text-[11px]">
            {servers.length} total • {servers.filter((s) => s.connected).length} online
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-emerald-400">
            <Activity className="w-3 h-3 animate-pulse" /> Live (3s)
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              void onServersChanged();
              void pollOverviews();
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button
            onClick={() => setModalMode({ open: true })}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#367bf0] hover:bg-[#2563eb] text-white font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Add Server
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300">
          {error}
        </div>
      )}

      {/* Server Cards Grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {servers.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 space-y-3">
            <Server className="w-10 h-10 text-slate-600" />
            <p>No servers configured yet.</p>
            <button
              onClick={() => setModalMode({ open: true })}
              className="px-3.5 py-2 rounded-lg bg-[#367bf0] hover:bg-[#2563eb] text-white font-semibold"
            >
              + Add Your First Server
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {servers.map((srv) => {
              const ov = overviews[srv.id];
              const isBusy = Boolean(loadingMap[srv.id]);
              const isActive = srv.id === activeId;
              const ramPct = parseRamPct(ov);
              const diskPct = parseDiskPct(ov);

              return (
                <div
                  key={srv.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between space-y-3 transition ${
                    isActive
                      ? 'bg-[#0b1324] border-[#367bf0]/60 shadow-lg shadow-[#367bf0]/10'
                      : 'bg-[#0b111e]/90 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {/* Card Top: Name, Status & Actions */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            srv.connected ? 'bg-emerald-400' : 'bg-slate-500'
                          }`}
                        />
                        <h3 className="font-semibold text-sm text-slate-100 truncate">{srv.name}</h3>
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-[#367bf0]/20 text-[#6ea8fe] text-[10px] font-medium">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                        {srv.username}@{srv.host}:{srv.port} ({srv.authType})
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => setModalMode({ open: true, profile: srv })}
                        title="Edit server configuration"
                        className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(confirmDeleteId === srv.id ? null : srv.id)}
                        title="Delete server"
                        className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {confirmDeleteId === srv.id && (
                    <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2">
                      <span className="text-rose-200">Delete {srv.name}?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => void handleDelete(srv.id)}
                          className="px-2 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-500"
                        >
                          Confirm
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Real-Time Metrics: IP, CPU, RAM, Hard Disk */}
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <Network className="w-3.5 h-3.5 text-sky-400" /> IP Address
                      </span>
                      <span className="font-mono text-slate-100">{ov?.ip || srv.host}</span>
                    </div>

                    <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <Cpu className="w-3.5 h-3.5 text-emerald-400" /> CPU
                      </span>
                      <span className="font-mono text-slate-100">
                        {srv.connected && ov
                          ? `${ov.cpuCores || '?'} cores • load ${ov.load || '-'}`
                          : 'Offline'}
                      </span>
                    </div>

                    <div className="px-2.5 py-2 rounded-lg bg-slate-950/70 border border-slate-800/80 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-400">
                          <MemoryStick className="w-3.5 h-3.5 text-violet-400" /> RAM
                        </span>
                        <span className="font-mono text-slate-100">
                          {srv.connected && ov?.memTotal
                            ? `${ov.memUsed} / ${ov.memTotal} MB (${ramPct}%)`
                            : 'Offline'}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-violet-500 transition-all duration-300"
                          style={{ width: `${srv.connected ? ramPct : 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="px-2.5 py-2 rounded-lg bg-slate-950/70 border border-slate-800/80 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-400">
                          <HardDrive className="w-3.5 h-3.5 text-amber-400" /> Hard Disk
                        </span>
                        <span className="font-mono text-slate-100">
                          {srv.connected && ov?.diskTotal
                            ? `${ov.diskUsed} / ${ov.diskTotal} (${ov.diskPct})`
                            : 'Offline'}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-amber-500 transition-all duration-300"
                          style={{ width: `${srv.connected ? diskPct : 0}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card Footer: Connect / Select */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                    <button
                      disabled={isBusy}
                      onClick={() => void toggleConnect(srv)}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium transition ${
                        srv.connected
                          ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {srv.connected ? <Unplug className="w-3.5 h-3.5" /> : <Plug className="w-3.5 h-3.5" />}
                      {isBusy ? 'Working...' : srv.connected ? 'Disconnect' : 'Connect'}
                    </button>

                    <button
                      onClick={() => onSelectServer(srv.id)}
                      disabled={isActive && srv.connected}
                      className="px-3 py-1.5 rounded-lg bg-[#367bf0]/20 hover:bg-[#367bf0]/30 border border-[#367bf0]/40 text-[#6ea8fe] font-medium disabled:opacity-50"
                    >
                      {isActive ? 'Selected' : 'Use Server'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {modalMode.open && (
        <ServerModal
          initialProfile={modalMode.profile}
          onClose={() => setModalMode({ open: false })}
          onSaved={() => {
            setModalMode({ open: false });
            void onServersChanged();
          }}
          onConnected={() => {
            setModalMode({ open: false });
            void onServersChanged();
          }}
        />
      )}
    </div>
  );
}
