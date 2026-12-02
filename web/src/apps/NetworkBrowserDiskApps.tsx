import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  HardDrive,
  Lock,
  RefreshCw,
  Shield,
} from 'lucide-react';
import { api } from '../api';
import type { BrowserStatus, DiskMount, PortEntry } from '../types';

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

const QUICK_BOOKMARKS = [
  { label: 'VS Code Web', url: 'https://vscode.dev/' },
  { label: 'DuckDuckGo', url: 'https://duckduckgo.com' },
  { label: 'GitHub', url: 'https://github.com' },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org' },
  { label: 'Hacker News', url: 'https://news.ycombinator.com' },
  { label: 'MDN', url: 'https://developer.mozilla.org' },
];

function isLoopbackUrl(u?: string): boolean {
  return Boolean(u && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(u));
}

export function BrowserApp({ serverId, initialUrl }: { serverId: string | null; initialUrl?: string }) {
  const [mode, setMode] = useState<'chromium' | 'tunnel'>(isLoopbackUrl(initialUrl) ? 'tunnel' : 'chromium');
  const [urlInput, setUrlInput] = useState(initialUrl || 'https://duckduckgo.com');
  const [tunnelUrl, setTunnelUrl] = useState(initialUrl || 'http://127.0.0.1:8080/');
  const [nonce, setNonce] = useState(0);

  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [frameSrc, setFrameSrc] = useState<string>('');
  const [frameDims, setFrameDims] = useState<{ w: number; h: number }>({ w: 1280, h: 800 });
  const [loading, setLoading] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [err, setErr] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lastMoveRef = useRef<number>(0);

  useEffect(() => {
    void api.browserStatus().then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialUrl) {
      setUrlInput(initialUrl);
      if (isLoopbackUrl(initialUrl)) {
        setMode('tunnel');
        setTunnelUrl(initialUrl);
      } else {
        setMode('chromium');
      }
    }
  }, [initialUrl]);

  useEffect(() => {
    if (mode !== 'chromium') {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }

    setErr('');
    setLoading(true);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const startTarget = urlInput.startsWith('http://127.0.0.1') && !initialUrl ? 'https://duckduckgo.com' : urlInput;
    const ws = new WebSocket(`${proto}//${window.location.host}/api/browser/ws?url=${encodeURIComponent(startTarget)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      const el = viewportRef.current;
      if (el) {
        const w = Math.max(480, Math.min(1920, Math.round(el.clientWidth)));
        const h = Math.max(320, Math.min(1200, Math.round(el.clientHeight)));
        ws.send(JSON.stringify({ type: 'resize', width: w, height: h }));
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as {
          type: string;
          data?: string;
          url?: string;
          engine?: string;
          loading?: boolean;
          width?: number;
          height?: number;
          error?: string;
        };
        switch (msg.type) {
          case 'ready':
            if (msg.engine) setStatus((prev) => ({ available: true, engine: msg.engine!, ...(prev || {}) }));
            break;
          case 'frame':
            if (msg.data) {
              setFrameSrc(`data:image/jpeg;base64,${msg.data}`);
              if (msg.width && msg.height) setFrameDims({ w: msg.width, h: msg.height });
            }
            break;
          case 'navigated':
            if (msg.url) setUrlInput(msg.url);
            break;
          case 'loading':
            setLoading(Boolean(msg.loading));
            if (msg.url) setUrlInput(msg.url);
            break;
          case 'error':
            setErr(msg.error || 'Chromium error');
            setLoading(false);
            break;
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      setErr('Failed to connect to Chromium WebSocket');
      setLoading(false);
    };
    ws.onclose = () => {
      setWsConnected(false);
      setLoading(false);
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== 'chromium') return;
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer: number | undefined;
    const obs = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const w = Math.max(480, Math.min(1920, Math.round(el.clientWidth)));
        const h = Math.max(320, Math.min(1200, Math.round(el.clientHeight)));
        ws.send(JSON.stringify({ type: 'resize', width: w, height: h }));
      }, 180);
    });
    obs.observe(el);
    return () => {
      window.clearTimeout(timer);
      obs.disconnect();
    };
  }, [mode]);

  const sendWS = (payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const navigateTo = (target: string) => {
    setErr('');
    setUrlInput(target);
    if (mode === 'tunnel') {
      setTunnelUrl(target);
      setNonce((n) => n + 1);
      return;
    }
    sendWS({ type: 'navigate', url: target });
  };

  const mapCoords = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = frameDims.w / Math.max(1, rect.width);
    const scaleY = frameDims.h / Math.max(1, rect.height);
    return {
      x: Math.round((e.clientX - rect.left) * scaleX),
      y: Math.round((e.clientY - rect.top) * scaleY),
    };
  };

  const mouseButton = (btn: number) => (btn === 2 ? 'right' : btn === 1 ? 'middle' : 'left');

  const proxySrc = serverId
    ? `/api/servers/${encodeURIComponent(serverId)}/browser/proxy?target=${encodeURIComponent(tunnelUrl)}&_t=${nonce}`
    : '';

  return (
    <div className="flex flex-col h-full text-xs bg-slate-950">
      {/* Browser Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 p-2 border-b border-slate-800 bg-slate-900/90">
        <div className="flex items-center gap-0.5 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
          <button
            onClick={() => setMode('chromium')}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition ${
              mode === 'chromium' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Browse the internet using Chromium"
          >
            <Globe className="w-3 h-3" /> Internet
          </button>
          <button
            onClick={() => setMode('tunnel')}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition ${
              mode === 'tunnel' ? 'bg-emerald-500/25 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Proxy loopback services over SSH tunnel"
          >
            <Shield className="w-3 h-3" /> SSH Tunnel
          </button>
        </div>

        {mode === 'chromium' && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => sendWS({ type: 'back' })}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              title="Back"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => sendWS({ type: 'forward' })}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              title="Forward"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button
          onClick={() => (mode === 'chromium' ? sendWS({ type: 'reload' }) : setNonce((n) => n + 1))}
          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
          title="Reload"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#6ea8fe]' : ''}`} />
        </button>

        <div className="flex-1 flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded px-2.5 py-1 focus-within:border-[#367bf0] min-w-[180px]">
          {urlInput.startsWith('https://') && <Lock className="w-3 h-3 text-emerald-400 shrink-0" />}
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && navigateTo(urlInput)}
            placeholder={mode === 'chromium' ? 'Search or enter URL (e.g. https://github.com)' : 'http://127.0.0.1:8080/'}
            className="flex-1 bg-transparent font-mono text-slate-200 focus:outline-none"
          />
        </div>

        <button
          onClick={() => navigateTo(urlInput)}
          className="px-3 py-1.5 rounded bg-[#367bf0] text-white font-medium hover:bg-[#367bf0]/90"
        >
          Go
        </button>

        {mode === 'chromium' && (
          <button
            onClick={() => void api.openExternalBrowser(urlInput).catch((e) => setErr((e as Error).message))}
            className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Open in native Chromium window"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Bookmarks + Engine Status Bar */}
      {mode === 'chromium' && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-b border-slate-800/80 bg-slate-900/50 text-[11px]">
          <div className="flex items-center gap-1 overflow-x-auto">
            {QUICK_BOOKMARKS.map((bm) => (
              <button
                key={bm.url}
                onClick={() => navigateTo(bm.url)}
                className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-300 whitespace-nowrap"
              >
                {bm.label}
              </button>
            ))}
          </div>
          <span className="text-slate-400 font-mono shrink-0 hidden sm:inline">
            {status?.available ? `${status.engine} • ${wsConnected ? 'Live' : 'Connecting'}` : 'Chromium unavailable'}
          </span>
        </div>
      )}

      {err && (
        <div className="px-3 py-1.5 bg-rose-500/10 text-rose-300 border-b border-rose-500/20">
          {err}
        </div>
      )}

      {/* Viewport */}
      {mode === 'chromium' ? (
        <div ref={viewportRef} className="flex-1 relative overflow-hidden bg-slate-950 flex items-center justify-center">
          {frameSrc ? (
            <img
              src={frameSrc}
              alt="Chromium Viewport"
              tabIndex={0}
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onMouseMove={(e) => {
                const now = performance.now();
                if (now - lastMoveRef.current < 40) return;
                lastMoveRef.current = now;
                const { x, y } = mapCoords(e);
                sendWS({ type: 'mouse', action: 'move', x, y });
              }}
              onMouseDown={(e) => {
                e.currentTarget.focus();
                const { x, y } = mapCoords(e);
                sendWS({ type: 'mouse', action: 'down', x, y, button: mouseButton(e.button) });
              }}
              onMouseUp={(e) => {
                const { x, y } = mapCoords(e);
                sendWS({ type: 'mouse', action: 'up', x, y, button: mouseButton(e.button) });
              }}
              onWheel={(e) => {
                const { x, y } = mapCoords(e);
                sendWS({ type: 'wheel', x, y, deltaX: e.deltaX, deltaY: e.deltaY });
              }}
              onKeyDown={(e) => {
                e.preventDefault();
                const text = e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : '';
                sendWS({
                  type: 'key',
                  action: 'down',
                  key: e.key,
                  code: e.code,
                  text,
                  keyCode: e.keyCode || e.which,
                });
                if (text) {
                  sendWS({ type: 'key', action: 'char', key: e.key, code: e.code, text });
                }
              }}
              onKeyUp={(e) => {
                e.preventDefault();
                sendWS({
                  type: 'key',
                  action: 'up',
                  key: e.key,
                  code: e.code,
                  keyCode: e.keyCode || e.which,
                });
              }}
              className="w-full h-full object-contain select-none outline-none cursor-default"
            />
          ) : (
            <div className="text-center text-slate-400 space-y-2 p-6">
              <Globe className="w-8 h-8 text-[#367bf0] mx-auto animate-pulse" />
              <div>{status?.available === false ? status.error : 'Starting Chromium browser session...'}</div>
            </div>
          )}
        </div>
      ) : !serverId ? (
        <div className="flex-1 flex items-center justify-center p-6 text-slate-400 text-center">
          Connect to an SSH server to use SSH Tunnel mode, or switch to Internet (Chromium).
        </div>
      ) : (
        <iframe
          title="Zuno Tunneled Browser"
          src={proxySrc}
          sandbox="allow-scripts allow-forms"
          className="flex-1 w-full bg-slate-950 border-0"
        />
      )}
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
