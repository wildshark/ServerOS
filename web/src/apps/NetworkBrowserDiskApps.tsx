import { useEffect, useState } from 'react';
import { Globe, RefreshCw, HardDrive } from 'lucide-react';
import { api } from '../api';
import type { DiskMount, PortEntry } from '../types';

export function PortsApp({
  serverId,
  onOpenBrowser,
}: {
  serverId: string;
  onOpenBrowser: (targetUrl: string) => void;
}) {
  const [ports, setPorts] = useState<PortEntry[]>([]);

  const load = async () => {
    const list = await api.listPorts(serverId);
    setPorts(list || []);
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const extractPort = (addr: string) => {
    const idx = addr.lastIndexOf(':');
    return idx >= 0 ? addr.slice(idx + 1) : '';
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <span className="text-slate-300 font-medium">Listening Sockets (ss -tulnp)</span>
        <button onClick={() => void load()} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        <table className="w-full text-left font-mono">
          <thead className="bg-slate-900/80 text-slate-400 border-b border-slate-800">
            <tr>
              <th className="px-3 py-2">Proto</th>
              <th className="px-3 py-2">Address</th>
              <th className="px-3 py-2">Process</th>
              <th className="px-3 py-2 text-right">Tunnel</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/50">
            {ports.map((p, i) => {
              const port = extractPort(p.address);
              return (
                <tr key={i} className="hover:bg-slate-800/40">
                  <td className="px-3 py-2 text-amber-300">{p.proto}</td>
                  <td className="px-3 py-2 text-slate-200">{p.address}</td>
                  <td className="px-3 py-2 text-slate-400">{p.process || '—'}</td>
                  <td className="px-3 py-2 text-right">
                    {port && (
                      <button
                        onClick={() => onOpenBrowser(`http://127.0.0.1:${port}/`)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30"
                      >
                        <Globe className="w-3 h-3" /> Open
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BrowserApp({ serverId, initialUrl }: { serverId: string; initialUrl?: string }) {
  const [urlInput, setUrlInput] = useState(initialUrl || 'http://127.0.0.1:8080/');
  const [activeUrl, setActiveUrl] = useState(initialUrl || 'http://127.0.0.1:8080/');
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (initialUrl) {
      setUrlInput(initialUrl);
      setActiveUrl(initialUrl);
    }
  }, [initialUrl]);

  const proxySrc = `/api/servers/${encodeURIComponent(serverId)}/browser/proxy?target=${encodeURIComponent(activeUrl)}&_t=${nonce}`;

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 p-2 border-b border-slate-800 bg-slate-900/80">
        <span className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[11px]">SSH TUNNEL</span>
        <input
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && setActiveUrl(urlInput)}
          placeholder="http://127.0.0.1:8080/"
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button
          onClick={() => {
            setActiveUrl(urlInput);
            setNonce((n) => n + 1);
          }}
          className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400"
        >
          Go
        </button>
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
          title="Reload"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      <iframe
        title="ServerOS Tunneled Browser"
        src={proxySrc}
        sandbox="allow-scripts allow-forms"
        className="flex-1 w-full bg-slate-950 border-0"
      />
    </div>
  );
}

export function DiskApp({ serverId }: { serverId: string }) {
  const [mounts, setMounts] = useState<DiskMount[]>([]);

  const load = async () => {
    const list = await api.listDisks(serverId);
    setMounts(list || []);
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <span className="text-slate-300 font-medium">Filesystems & Storage (df -hT)</span>
        <button onClick={() => void load()} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {mounts.map((m, idx) => {
          const pct = parseInt(m.usePct.replace('%', ''), 10) || 0;
          return (
            <div key={idx} className="p-3 rounded-lg bg-slate-900/70 border border-slate-800">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-amber-400" />
                  <span className="font-mono font-semibold text-slate-100">{m.mount}</span>
                  <span className="text-slate-500 font-mono">({m.filesystem} • {m.type})</span>
                </div>
                <span className="font-mono text-slate-300">{m.used} / {m.size} ({m.usePct})</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${pct > 85 ? 'bg-rose-500' : pct > 65 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                  style={{ width: `${Math.min(100, pct)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
