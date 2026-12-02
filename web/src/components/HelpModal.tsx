import { useEffect, useState } from 'react';
import { CheckCircle2, Info, Keyboard, RefreshCw, Settings, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { HelpTopic } from '../types';

interface Props {
  topic: HelpTopic;
  persistSession: boolean;
  onTogglePersistSession: (next: boolean) => void;
  onClearSession: () => void;
  onOpenAppearance: () => void;
  onChangeTopic: (topic: HelpTopic) => void;
  onClose: () => void;
}

const TABS: { id: HelpTopic; label: string; icon: typeof Info }[] = [
  { id: 'about', label: 'About', icon: Info },
  { id: 'shortcuts', label: 'Shortcut Keys', icon: Keyboard },
  { id: 'update', label: 'Check for Updates', icon: RefreshCw },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: 'Ctrl + K', desc: 'Open Spotlight app launcher' },
  { keys: 'Alt + 1 .. 4', desc: 'Switch virtual desktop workspace (activities keep running in background)' },
  { keys: 'Ctrl + C / Ctrl + X / Ctrl + V', desc: 'Copy, Cut, and Paste text (also available via right-click menu)' },
  { keys: 'Ctrl + A', desc: 'Select all text in active field or panel' },
  { keys: 'Drag Window Edges / Corners', desc: 'Resize window horizontally, vertically, or diagonally' },
  { keys: 'Drag Titlebar to Edge / Corner', desc: 'Split window into half-screen or quarter-screen tile' },
  { keys: 'Drag Between Split Windows', desc: 'Resize adjacent horizontal or vertical split windows' },
  { keys: 'Double-Click Titlebar', desc: 'Maximize or restore window' },
];

export function HelpModal({
  topic,
  persistSession,
  onTogglePersistSession,
  onClearSession,
  onOpenAppearance,
  onChangeTopic,
  onClose,
}: Props) {
  const [checking, setChecking] = useState(false);
  const [healthInfo, setHealthInfo] = useState<{ status: string; version: string } | null>(null);
  const [checkErr, setCheckErr] = useState('');

  const checkUpdate = async () => {
    setChecking(true);
    setCheckErr('');
    try {
      const res = await api.health();
      setHealthInfo(res);
    } catch (e) {
      setCheckErr((e as Error).message || 'Failed to check backend version');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (topic === 'update') {
      void checkUpdate();
    }
  }, [topic]);

  return (
    <div
      className="fixed inset-0 z-[9600] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl bg-[#0b111e] border border-[#367bf0]/40 shadow-2xl overflow-hidden text-xs"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-[#070b14]">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[#367bf0]" />
            <span className="font-semibold text-slate-100 text-sm">Zuno Help &amp; Settings</span>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex border-b border-slate-800 bg-[#080d18] px-2 pt-2 gap-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = topic === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onChangeTopic(t.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-t-lg font-medium transition ${
                  active
                    ? 'bg-[#0b111e] text-[#6ea8fe] border-t border-x border-slate-800'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="p-5 space-y-4 max-h-[65vh] overflow-y-auto select-text">
          {topic === 'about' && (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-bold text-slate-100">Zuno — Linux Server Desktop</h3>
                <p className="text-slate-400 mt-1">
                  Version <span className="font-mono text-[#6ea8fe]">2.0.0</span> • Zero-agent desktop environment for
                  managing Linux servers exclusively over plain SSH &amp; SFTP.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-slate-400">Backend</div>
                  <div className="text-slate-100 font-medium mt-0.5">Go • SSH / SFTP / PTY / MCP</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-slate-400">Frontend</div>
                  <div className="text-slate-100 font-medium mt-0.5">React 19 • TypeScript • xterm.js</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-slate-400">Security</div>
                  <div className="text-slate-100 font-medium mt-0.5">AES-256-GCM Vault • Loopback Tunnel</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="text-slate-400">Integrated Apps</div>
                  <div className="text-slate-100 font-medium mt-0.5">16 Server, S3 &amp; MCP Tools</div>
                </div>
              </div>
            </div>
          )}

          {topic === 'shortcuts' && (
            <div className="space-y-2">
              {SHORTCUTS.map((s) => (
                <div
                  key={s.keys}
                  className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800"
                >
                  <span className="text-slate-300">{s.desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-[#6ea8fe] shrink-0">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          )}

          {topic === 'update' && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-slate-100">
                      {checking
                        ? 'Checking Zuno version...'
                        : healthInfo
                        ? `Zuno v${healthInfo.version} is up to date`
                        : 'Zuno v2.0.0'}
                    </div>
                    <div className="text-slate-400 mt-0.5">
                      {checkErr ? checkErr : healthInfo ? `Backend status: ${healthInfo.status}` : 'Local build'}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => void checkUpdate()}
                  disabled={checking}
                  className="px-3 py-1.5 rounded-lg bg-[#367bf0] hover:bg-[#2563eb] text-white font-medium disabled:opacity-50"
                >
                  {checking ? 'Checking...' : 'Re-check'}
                </button>
              </div>
            </div>
          )}

          {topic === 'settings' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <div className="font-medium text-slate-100">Session Persistence &amp; Resume</div>
                  <div className="text-slate-400 mt-0.5">
                    Keep open apps, split layouts, and workspace state when closing Zuno.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={persistSession}
                  onChange={(e) => onTogglePersistSession(e.target.checked)}
                  className="w-4 h-4 accent-[#367bf0] cursor-pointer"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <div className="font-medium text-slate-100">Desktop Appearance &amp; Taskbar</div>
                  <div className="text-slate-400 mt-0.5">Configure wallpapers, dock position, and auto-hide.</div>
                </div>
                <button
                  onClick={() => {
                    onClose();
                    onOpenAppearance();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium"
                >
                  Open Appearance
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                <div>
                  <div className="font-medium text-slate-100">Reset Saved Session</div>
                  <div className="text-slate-400 mt-0.5">Close all saved windows and reset workspace layout.</div>
                </div>
                <button
                  onClick={onClearSession}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Session
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
