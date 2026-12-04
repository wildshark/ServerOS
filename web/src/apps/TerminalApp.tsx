import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Columns2, Edit3, Plus, RotateCw, Rows2, Square, Terminal as TerminalIcon, X } from 'lucide-react';
import { api } from '../api';
import type { LocalShellInfo, WSLTerminalProfile } from '../types';
import { readClipboardText, writeClipboardText } from '../components/ClipboardMenu';
import { pushNotification } from '../components/NotificationCenter';

export type TermStatus = 'active' | 'idle' | 'busy' | 'disconnected';
export type SplitMode = 'none' | 'vertical' | 'horizontal';

interface TerminalTab {
  id: string;
  title: string;
  wsPath: string;
  subtitle: string;
  status: TermStatus;
  reconnectSeq: number;
}

const STATUS_STYLE: Record<TermStatus, { dot: string; text: string; label: string }> = {
  active: { dot: 'bg-emerald-400', text: 'text-emerald-400', label: 'active' },
  busy: { dot: 'bg-amber-400 animate-pulse', text: 'text-amber-400', label: 'busy' },
  idle: { dot: 'bg-sky-400', text: 'text-sky-400', label: 'idle' },
  disconnected: { dot: 'bg-rose-500', text: 'text-rose-400', label: 'disconnected' },
};

function TerminalPane({
  tab,
  visible,
  focused,
  onFocus,
  onStatusChange,
  onReconnect,
}: {
  tab: TerminalTab;
  visible: boolean;
  focused: boolean;
  onFocus: () => void;
  onStatusChange: (status: TermStatus) => void;
  onReconnect: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const focusedRef = useRef(focused);
  const visibleRef = useRef(visible);
  const statusCbRef = useRef(onStatusChange);

  focusedRef.current = focused;
  visibleRef.current = visible;
  statusCbRef.current = onStatusChange;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      scrollback: 5000,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: {
        background: '#070b14',
        foreground: '#e2e8f0',
        cursor: '#367bf0',
        selectionBackground: 'rgba(54, 123, 240, 0.3)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}${tab.wsPath}`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    let idleTimer: number | null = null;
    let closed = false;

    const bumpBusy = () => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      statusCbRef.current('busy');
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (!closed && ws.readyState === WebSocket.OPEN) {
          statusCbRef.current(visibleRef.current && focusedRef.current ? 'active' : 'idle');
        }
      }, 1400);
    };

    const syncFit = () => {
      if (!visibleRef.current || el.clientWidth === 0 || el.clientHeight === 0) return;
      fit.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };

    ws.onopen = () => {
      statusCbRef.current(visibleRef.current && focusedRef.current ? 'active' : 'idle');
      requestAnimationFrame(syncFit);
      pushNotification({
        title: `Terminal Ready · ${tab.title}`,
        message: `Interactive PTY session connected (${tab.subtitle}).`,
        level: 'success',
        category: 'terminal',
        groupKey: `term-open:${tab.subtitle}`,
        durationMs: 3500,
      });
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(ev.data));
      } else if (typeof ev.data === 'string') {
        term.write(ev.data);
      }
      bumpBusy();
    };

    ws.onerror = () => {
      if (!closed) statusCbRef.current('disconnected');
    };

    ws.onclose = () => {
      closed = true;
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      statusCbRef.current('disconnected');
      term.write('\r\n\x1b[33m[Session disconnected]\x1b[0m\r\n');
      pushNotification({
        title: `Terminal Disconnected · ${tab.title}`,
        message: `PTY session closed (${tab.subtitle}). Click Reconnect to resume.`,
        level: 'warning',
        category: 'terminal',
        groupKey: `term-close:${tab.id}`,
      });
    };

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      const isCopy = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c' && (ev.shiftKey || term.hasSelection());
      if (isCopy && term.hasSelection()) {
        void writeClipboardText(term.getSelection());
        return false;
      }
      const isPaste = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'v' && ev.shiftKey;
      if (isPaste) {
        void readClipboardText().then((txt) => {
          if (txt && ws.readyState === WebSocket.OPEN) {
            ws.send(new TextEncoder().encode(txt));
          }
        });
        return false;
      }
      return true;
    });

    const disp = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(new TextEncoder().encode(data));
        if (data.includes('\r') || data.includes('\n')) {
          bumpBusy();
        }
      }
    });

    const ro = new ResizeObserver(() => syncFit());
    ro.observe(el);

    return () => {
      closed = true;
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      ro.disconnect();
      disp.dispose();
      ws.close();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      wsRef.current = null;
    };
  }, [tab.wsPath, tab.reconnectSeq]);

  // Refit & update active/idle status when tab visibility or focus changes
  useEffect(() => {
    if (visible && focused) {
      requestAnimationFrame(() => {
        if (fitRef.current && hostRef.current && hostRef.current.clientWidth > 0) {
          fitRef.current.fit();
          if (wsRef.current?.readyState === WebSocket.OPEN && termRef.current) {
            wsRef.current.send(JSON.stringify({ type: 'resize', cols: termRef.current.cols, rows: termRef.current.rows }));
          }
        }
        termRef.current?.focus();
      });
    }
    if (tab.status !== 'disconnected' && tab.status !== 'busy') {
      const next: TermStatus = visible && focused ? 'active' : 'idle';
      if (tab.status !== next) onStatusChange(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, focused]);

  const st = STATUS_STYLE[tab.status];

  return (
    <div
      onMouseDown={onFocus}
      className={`flex flex-col min-w-0 min-h-0 bg-[#070b14] ${
        visible ? 'flex-1' : 'hidden'
      } ${focused ? 'ring-1 ring-inset ring-[#367bf0]/60' : 'border border-slate-800/70'}`}
    >
      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] border-b border-slate-800/80 bg-[#0b111e] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[#6ea8fe] font-mono truncate">{tab.title}</span>
          <span className="text-slate-600 font-mono hidden sm:inline truncate">{tab.subtitle}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className={`inline-flex items-center gap-1.5 font-mono ${st.text}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
            {st.label}
          </span>
          {tab.status === 'disconnected' && (
            <button
              type="button"
              onClick={onReconnect}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#367bf0]/20 text-[#6ea8fe] hover:bg-[#367bf0]/30 text-[10px]"
              title="Reconnect terminal session"
            >
              <RotateCw className="w-3 h-3" /> Reconnect
            </button>
          )}
        </div>
      </div>
      <div ref={hostRef} className="flex-1 min-h-0 p-2 overflow-hidden" />
    </div>
  );
}

let termCounter = 1;
function createTab(title?: string, wsPath = '', subtitle = ''): TerminalTab {
  const num = termCounter++;
  return {
    id: `term-${num}-${Date.now()}`,
    title: title || `Terminal ${num}`,
    wsPath,
    subtitle: subtitle || 'kali-ssh://xterm-256color',
    status: 'idle',
    reconnectSeq: 0,
  };
}

function buildWSLPath(kind: string, distro = '', profileId = ''): string {
  const qs = new URLSearchParams({ kind });
  if (distro) qs.set('distro', distro);
  if (profileId) qs.set('profileId', profileId);
  return `/api/wsl/terminal?${qs.toString()}`;
}

export function TerminalApp({
  serverId,
  defaultShell,
}: {
  serverId?: string | null;
  defaultShell?: { kind: string; distro?: string; title?: string; profileId?: string } | null;
}) {
  const initialPath = defaultShell
    ? buildWSLPath(defaultShell.kind, defaultShell.distro, defaultShell.profileId)
    : serverId
    ? `/api/servers/${encodeURIComponent(serverId)}/terminal`
    : buildWSLPath('powershell');
  const initialSub = defaultShell
    ? `${defaultShell.kind}://${defaultShell.distro || 'local'}`
    : serverId
    ? 'kali-ssh://xterm-256color'
    : 'powershell://local';

  const [tabs, setTabs] = useState<TerminalTab[]>(() => [
    createTab(defaultShell?.title || (serverId ? 'SSH Terminal 1' : 'PowerShell 1'), initialPath, initialSub),
  ]);
  const [primaryId, setPrimaryId] = useState<string>(() => tabs[0].id);
  const [secondaryId, setSecondaryId] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<SplitMode>('none');
  const [focusedPane, setFocusedPane] = useState<'primary' | 'secondary'>('primary');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [shells, setShells] = useState<LocalShellInfo[]>([]);
  const [profiles, setProfiles] = useState<WSLTerminalProfile[]>([]);
  const [selectedShellKey, setSelectedShellKey] = useState<string>(serverId && !defaultShell ? 'ssh' : 'powershell');

  useEffect(() => {
    void Promise.all([api.wslDistros().catch(() => null), api.wslProfiles().catch(() => [])]).then(([d, p]) => {
      if (d?.shells) setShells(d.shells);
      if (p) setProfiles(p);
    });
  }, []);

  // Reset primary tab when serverId or defaultShell explicitly changes
  useEffect(() => {
    if (defaultShell) {
      const wsP = buildWSLPath(defaultShell.kind, defaultShell.distro, defaultShell.profileId);
      const first = createTab(defaultShell.title || defaultShell.distro || defaultShell.kind, wsP, `${defaultShell.kind}://${defaultShell.distro || 'local'}`);
      setTabs([first]);
      setPrimaryId(first.id);
      setSecondaryId(null);
      setSplitMode('none');
      setFocusedPane('primary');
      return;
    }
    if (serverId) {
      const first = createTab('SSH Terminal 1', `/api/servers/${encodeURIComponent(serverId)}/terminal`, 'kali-ssh://xterm-256color');
      setTabs([first]);
      setPrimaryId(first.id);
      setSecondaryId(null);
      setSplitMode('none');
      setFocusedPane('primary');
    }
  }, [serverId, defaultShell?.kind, defaultShell?.distro, defaultShell?.profileId, defaultShell?.title]);

  const updateStatus = useCallback((id: string, status: TermStatus) => {
    setTabs((prev) => prev.map((t) => (t.id === id && t.status !== status ? { ...t, status } : t)));
  }, []);

  const resolveSelectedTarget = useCallback(
    (overrideKey?: string): { title: string; wsPath: string; subtitle: string } => {
      const key = overrideKey || selectedShellKey;
      if (key === 'ssh' && serverId) {
        return {
          title: `SSH ${termCounter}`,
          wsPath: `/api/servers/${encodeURIComponent(serverId)}/terminal`,
          subtitle: 'kali-ssh://xterm-256color',
        };
      }
      if (key.startsWith('profile:')) {
        const pid = key.slice('profile:'.length);
        const prof = profiles.find((p) => p.id === pid);
        if (prof) {
          return {
            title: prof.name,
            wsPath: buildWSLPath(prof.kind, prof.distro, prof.id),
            subtitle: `${prof.kind}://${prof.distro || 'profile'}`,
          };
        }
      }
      const sh = shells.find((s) => s.id === key);
      if (sh) {
        return {
          title: sh.distro ? `${sh.distro}` : sh.name,
          wsPath: buildWSLPath(sh.kind, sh.distro),
          subtitle: `${sh.kind}://${sh.distro || 'local'}`,
        };
      }
      return {
        title: `PowerShell ${termCounter}`,
        wsPath: buildWSLPath('powershell'),
        subtitle: 'powershell://local',
      };
    },
    [selectedShellKey, serverId, profiles, shells]
  );

  const addTab = useCallback(
    (overrideKey?: string) => {
      const target = resolveSelectedTarget(overrideKey);
      const nt = createTab(target.title, target.wsPath, target.subtitle);
      setTabs((prev) => [...prev, nt]);
      if (splitMode !== 'none' && focusedPane === 'secondary') {
        setSecondaryId(nt.id);
      } else {
        setPrimaryId(nt.id);
      }
      return nt;
    },
    [resolveSelectedTarget, splitMode, focusedPane]
  );

  const selectTab = (id: string) => {
    if (splitMode !== 'none' && focusedPane === 'secondary') {
      if (id === primaryId) {
        setFocusedPane('primary');
      } else {
        setSecondaryId(id);
      }
      return;
    }
    if (splitMode !== 'none' && id === secondaryId) {
      setFocusedPane('secondary');
      return;
    }
    setPrimaryId(id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (next.length === 0) {
        const target = resolveSelectedTarget();
        const fresh = createTab(target.title, target.wsPath, target.subtitle);
        setPrimaryId(fresh.id);
        setSecondaryId(null);
        setSplitMode('none');
        setFocusedPane('primary');
        return [fresh];
      }
      if (primaryId === id) {
        const fallback = next.find((t) => t.id !== secondaryId) || next[0];
        setPrimaryId(fallback.id);
      }
      if (secondaryId === id) {
        const other = next.find((t) => t.id !== primaryId);
        if (other) {
          setSecondaryId(other.id);
        } else {
          setSecondaryId(null);
          setSplitMode('none');
          setFocusedPane('primary');
        }
      }
      return next;
    });
  };

  const startRename = (tab: TerminalTab) => {
    setRenamingId(tab.id);
    setRenameValue(tab.title);
  };

  const commitRename = () => {
    if (renamingId) {
      const clean = renameValue.trim();
      if (clean) {
        setTabs((prev) => prev.map((t) => (t.id === renamingId ? { ...t, title: clean } : t)));
      }
      setRenamingId(null);
    }
  };

  const toggleSplit = (mode: 'vertical' | 'horizontal') => {
    if (splitMode === mode) {
      setSplitMode('none');
      setFocusedPane('primary');
      return;
    }
    let sec = secondaryId;
    if (!sec || sec === primaryId || !tabs.some((t) => t.id === sec)) {
      const other = tabs.find((t) => t.id !== primaryId);
      if (other) {
        sec = other.id;
      } else {
        const target = resolveSelectedTarget();
        const nt = createTab(target.title, target.wsPath, target.subtitle);
        setTabs((prev) => [...prev, nt]);
        sec = nt.id;
      }
      setSecondaryId(sec);
    }
    setSplitMode(mode);
  };

  const reconnectTab = (id: string) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'idle', reconnectSeq: t.reconnectSeq + 1 } : t)));
  };

  return (
    <div className="flex flex-col h-full bg-[#070b14] text-slate-200 select-none">
      {/* Multi-Terminal Tab Bar & Split Controls */}
      <div className="flex items-center gap-1 px-1.5 pt-1 bg-[#0b111e] border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto pb-1" role="tablist" aria-label="Terminal sessions">
          {tabs.map((tab) => {
            const isPrimary = tab.id === primaryId;
            const isSecondary = splitMode !== 'none' && tab.id === secondaryId;
            const isShown = isPrimary || isSecondary;
            const st = STATUS_STYLE[tab.status];
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isShown}
                onClick={() => selectTab(tab.id)}
                onDoubleClick={() => startRename(tab)}
                title={`${tab.title} (${st.label}) — Double-click to rename`}
                className={`group flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] cursor-pointer border shrink-0 transition ${
                  isShown
                    ? 'bg-[#070b14] border-[#367bf0]/50 text-slate-100'
                    : 'bg-slate-900/50 border-slate-800/80 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${st.dot}`} />
                <TerminalIcon className="w-3 h-3 text-[#6ea8fe] shrink-0" />
                {renamingId === tab.id ? (
                  <input
                    autoFocus
                    value={renameValue}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setRenamingId(null);
                    }}
                    className="w-24 bg-slate-900 border border-[#367bf0] rounded px-1 py-0 text-[11px] text-slate-100 outline-none"
                    aria-label="Rename terminal tab"
                  />
                ) : (
                  <span className="max-w-[130px] truncate font-medium">{tab.title}</span>
                )}
                {isSecondary && <span className="text-[9px] px-1 rounded bg-[#367bf0]/20 text-[#6ea8fe]">Split</span>}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    startRename(tab);
                  }}
                  title="Rename tab"
                  aria-label={`Rename ${tab.title}`}
                  className="opacity-0 group-hover:opacity-70 hover:!opacity-100 p-0.5 rounded hover:bg-slate-800"
                >
                  <Edit3 className="w-2.5 h-2.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  title="Close terminal"
                  aria-label={`Close ${tab.title}`}
                  className="opacity-60 hover:opacity-100 p-0.5 rounded hover:bg-rose-500/20 hover:text-rose-400"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
          <select
            value={selectedShellKey}
            onChange={(e) => setSelectedShellKey(e.target.value)}
            aria-label="Shell profile for new terminal"
            className="bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-[11px] text-slate-300 focus:outline-none focus:border-[#367bf0] shrink-0"
          >
            {serverId && <option value="ssh">SSH Server</option>}
            {shells.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            {profiles.map((p) => (
              <option key={p.id} value={`profile:${p.id}`}>
                Profile: {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => addTab()}
            title="New Terminal Tab"
            aria-label="New Terminal Tab"
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#6ea8fe] hover:bg-[#367bf0]/15 border border-transparent hover:border-[#367bf0]/30 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New</span>
          </button>
        </div>

        {/* Split-Screen Controls */}
        <div className="flex items-center gap-1 pb-1 pl-1 border-l border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => toggleSplit('vertical')}
            title="Split Vertical (Side by Side)"
            aria-label="Split Vertical"
            className={`p-1 rounded border text-[11px] transition ${
              splitMode === 'vertical'
                ? 'bg-[#367bf0]/25 border-[#367bf0]/60 text-[#6ea8fe]'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => toggleSplit('horizontal')}
            title="Split Horizontal (Top / Bottom)"
            aria-label="Split Horizontal"
            className={`p-1 rounded border text-[11px] transition ${
              splitMode === 'horizontal'
                ? 'bg-[#367bf0]/25 border-[#367bf0]/60 text-[#6ea8fe]'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
          {splitMode !== 'none' && (
            <button
              type="button"
              onClick={() => {
                setSplitMode('none');
                setFocusedPane('primary');
              }}
              title="Single Terminal View"
              aria-label="Single Terminal View"
              className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Terminal Panes Container (all tabs stay mounted to preserve PTY & scrollback state) */}
      <div
        className={`flex-1 min-h-0 flex ${
          splitMode === 'horizontal' ? 'flex-col gap-1 p-1' : splitMode === 'vertical' ? 'flex-row gap-1 p-1' : 'flex-col'
        }`}
      >
        {tabs.map((tab) => {
          const isPrimary = tab.id === primaryId;
          const isSecondary = splitMode !== 'none' && tab.id === secondaryId;
          const visible = isPrimary || isSecondary;
          const focused =
            splitMode === 'none'
              ? isPrimary
              : (focusedPane === 'primary' && isPrimary) || (focusedPane === 'secondary' && isSecondary);
          return (
            <TerminalPane
              key={tab.id}
              tab={tab}
              visible={visible}
              focused={focused}
              onFocus={() => setFocusedPane(isSecondary ? 'secondary' : 'primary')}
              onStatusChange={(s) => updateStatus(tab.id, s)}
              onReconnect={() => reconnectTab(tab.id)}
            />
          );
        })}
      </div>
    </div>
  );
}
