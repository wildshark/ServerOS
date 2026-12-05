import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  Info,
  Settings2,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type { AppId } from '../types';

export type NotificationLevel = 'success' | 'error' | 'warning' | 'info';
export type NotificationCategory =
  | 'terminal'
  | 'deployment'
  | 'system'
  | 'database'
  | 'traffic'
  | 'upload'
  | 'hardware'
  | 'update'
  | 'action';

export interface NotificationAction {
  label: string;
  openApp?: AppId;
}

export interface ZunoNotificationInput {
  title?: string;
  message: string;
  level?: NotificationLevel;
  category?: NotificationCategory;
  sourceApp?: string;
  groupKey?: string;
  durationMs?: number;
  actions?: NotificationAction[];
}

export interface ZunoNotification extends ZunoNotificationInput {
  id: string;
  level: NotificationLevel;
  category: NotificationCategory;
  sourceApp: string;
  count: number;
  read: boolean;
  createdAt: string;
}

export interface NotificationSettings {
  durationMs: number; // 0 = manual dismiss only
  soundEnabled: boolean;
  desktopEnabled: boolean;
  doNotDisturb: boolean;
  position: 'top-right' | 'bottom-right';
  compact: boolean;
  mutedApps: string[];
}

const HISTORY_KEY = 'zuno_notifications_v1';
const SETTINGS_KEY = 'zuno_notification_settings_v1';

const DEFAULT_SETTINGS: NotificationSettings = {
  durationMs: 5000,
  soundEnabled: false,
  desktopEnabled: false,
  doNotDisturb: false,
  position: 'top-right',
  compact: false,
  mutedApps: [],
};

/** Global helper for any Zuno app or component to emit a real-time notification. */
export function pushNotification(input: ZunoNotificationInput) {
  window.dispatchEvent(new CustomEvent('zuno:notify', { detail: input }));
}

function loadSettings(): NotificationSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<NotificationSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      mutedApps: Array.isArray(parsed.mutedApps) ? parsed.mutedApps : [],
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadHistory(): ZunoNotification[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ZunoNotification[];
    return Array.isArray(parsed) ? parsed.slice(0, 100) : [];
  } catch {
    return [];
  }
}

/** Synthesize a clean, non-intrusive notification chime via Web Audio API. */
function playAlertTone(level: NotificationLevel) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = level === 'error' ? 'triangle' : 'sine';
    const freqs: Record<NotificationLevel, [number, number]> = {
      success: [587.33, 880],
      info: [523.25, 659.25],
      warning: [440, 392],
      error: [349.23, 261.63],
    };
    const [f1, f2] = freqs[level];
    osc.frequency.setValueAtTime(f1, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(f2, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.23);
    setTimeout(() => void ctx.close(), 350);
  } catch {
    // ignore audio autoplay restrictions
  }
}

const LEVEL_META: Record<
  NotificationLevel,
  { icon: typeof Info; border: string; badge: string; iconColor: string; bar: string }
> = {
  success: {
    icon: CheckCircle2,
    border: 'border-emerald-500/45',
    badge: 'bg-emerald-500/15 text-emerald-400',
    iconColor: 'text-emerald-400',
    bar: 'bg-emerald-500',
  },
  error: {
    icon: XCircle,
    border: 'border-rose-500/50',
    badge: 'bg-rose-500/15 text-rose-400',
    iconColor: 'text-rose-400',
    bar: 'bg-rose-500',
  },
  warning: {
    icon: AlertTriangle,
    border: 'border-amber-500/45',
    badge: 'bg-amber-500/15 text-amber-400',
    iconColor: 'text-amber-400',
    bar: 'bg-amber-500',
  },
  info: {
    icon: Info,
    border: 'border-[#367bf0]/45',
    badge: 'bg-[#367bf0]/15 text-[#6ea8fe]',
    iconColor: 'text-[#6ea8fe]',
    bar: 'bg-[#367bf0]',
  },
};

export function useNotificationCenter() {
  const [history, setHistory] = useState<ZunoNotification[]>(loadHistory);
  const [popups, setPopups] = useState<ZunoNotification[]>([]);
  const [settings, setSettings] = useState<NotificationSettings>(loadSettings);
  const timersRef = useRef<Map<string, number>>(new Map());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 100)));
    } catch {
      // ignore quota errors
    }
  }, [history]);

  const updateSettings = useCallback((patch: Partial<NotificationSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleMuteApp = useCallback((appName: string) => {
    setSettings((prev) => {
      const muted = prev.mutedApps.includes(appName)
        ? prev.mutedApps.filter((a) => a !== appName)
        : [...prev.mutedApps, appName];
      const next = { ...prev, mutedApps: muted };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const dismissPopup = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    setPopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const scheduleDismiss = useCallback((id: string, durationMs: number) => {
    const prevTimer = timersRef.current.get(id);
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);
    if (durationMs <= 0) return;
    const t = window.setTimeout(() => {
      timersRef.current.delete(id);
      setPopups((prev) => prev.filter((p) => p.id !== id));
    }, durationMs);
    timersRef.current.set(id, t);
  }, []);

  const pausePopup = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
  }, []);

  const resumePopup = useCallback(
    (id: string) => {
      const dur = settingsRef.current.durationMs;
      if (dur > 0) scheduleDismiss(id, Math.min(dur, 3500));
    },
    [scheduleDismiss]
  );

  const notify = useCallback(
    (raw: ZunoNotificationInput | string) => {
      const input: ZunoNotificationInput = typeof raw === 'string' ? { message: raw } : raw;
      const message = (input.message || '').trim();
      if (!message) return;

      const level: NotificationLevel = input.level || 'info';
      const category: NotificationCategory = input.category || 'action';
      const sourceApp = input.sourceApp || input.title || category.toUpperCase();
      const groupKey = input.groupKey || `${category}:${level}:${input.title || message.slice(0, 32)}`;
      const now = new Date().toISOString();
      const id = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const item: ZunoNotification = {
        id,
        title: input.title,
        message,
        level,
        category,
        sourceApp,
        groupKey,
        durationMs: input.durationMs,
        actions: input.actions,
        count: 1,
        read: false,
        createdAt: now,
      };

      setHistory((prev) => {
        const idx = prev.findIndex(
          (n) => !n.read && n.groupKey === groupKey && Date.now() - new Date(n.createdAt).getTime() < 60_000
        );
        if (idx >= 0) {
          const updated = { ...prev[idx], message, actions: input.actions || prev[idx].actions, count: prev[idx].count + 1, createdAt: now };
          const next = [...prev];
          next.splice(idx, 1);
          return [updated, ...next].slice(0, 100);
        }
        return [item, ...prev].slice(0, 100);
      });

      const cfg = settingsRef.current;
      const isAppMuted = cfg.mutedApps.includes(sourceApp);
      if (!cfg.doNotDisturb && !isAppMuted) {
        let popupId = id;
        setPopups((prev) => {
          const idx = prev.findIndex((p) => p.groupKey === groupKey);
          if (idx >= 0) {
            popupId = prev[idx].id;
            const updated = { ...prev[idx], message, actions: input.actions || prev[idx].actions, count: prev[idx].count + 1, createdAt: now };
            const next = [...prev];
            next[idx] = updated;
            return next;
          }
          return [item, ...prev].slice(0, 4);
        });
        const dur = input.durationMs ?? cfg.durationMs;
        if (dur > 0) scheduleDismiss(popupId, dur);

        if (cfg.soundEnabled) playAlertTone(level);
        if (cfg.desktopEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(input.title || `Zuno (${level.toUpperCase()})`, { body: message });
          } catch {
            // ignore desktop notification errors
          }
        }
      }
    },
    [scheduleDismiss]
  );

  useEffect(() => {
    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<ZunoNotificationInput>).detail;
      if (detail?.message) notify(detail);
    };
    window.addEventListener('zuno:notify', onEvent);
    return () => window.removeEventListener('zuno:notify', onEvent);
  }, [notify]);

  const unreadCount = useMemo(() => history.filter((n) => !n.read).length, [history]);
  const hasUnreadAlert = useMemo(
    () => history.some((n) => !n.read && (n.level === 'error' || n.level === 'warning')),
    [history]
  );

  const markRead = useCallback((id: string) => {
    setHistory((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const markAllRead = useCallback(() => {
    setHistory((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const removeHistory = useCallback((id: string) => {
    setHistory((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
  }, []);

  return {
    history,
    popups,
    settings,
    unreadCount,
    hasUnreadAlert,
    notify,
    dismissPopup,
    pausePopup,
    resumePopup,
    updateSettings,
    toggleMuteApp,
    markRead,
    markAllRead,
    removeHistory,
    clearHistory,
  };
}

/** Non-intrusive pop-up stack (top-right default, or bottom-right if configured). */
export function NotificationPopups({
  popups,
  settings,
  onDismiss,
  onPause,
  onResume,
  onOpenCenter,
  onOpenApp,
  onMuteApp,
}: {
  popups: ZunoNotification[];
  settings: NotificationSettings;
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onOpenCenter: () => void;
  onOpenApp: (appId: AppId) => void;
  onMuteApp: (appName: string) => void;
}) {
  if (!popups.length) return null;
  const posCls = settings.position === 'bottom-right' ? 'bottom-14 right-3' : 'top-11 right-3';

  return (
    <div
      className={`fixed ${posCls} z-[9850] w-80 sm:w-96 flex flex-col gap-2 pointer-events-none`}
      aria-live="polite"
      aria-label="Notifications"
    >
      {popups.map((n) => {
        const meta = LEVEL_META[n.level];
        const Icon = meta.icon;
        return (
          <div
            key={n.id}
            onMouseEnter={() => onPause(n.id)}
            onMouseLeave={() => onResume(n.id)}
            onClick={onOpenCenter}
            className={`pointer-events-auto relative overflow-hidden rounded-xl bg-[#0b111e]/95 backdrop-blur-md border ${meta.border} shadow-2xl ${
              settings.compact ? 'p-2' : 'p-3'
            } cursor-pointer transition-all`}
          >
            <div className={`absolute left-0 top-0 bottom-0 w-1 ${meta.bar}`} />
            <div className="flex items-start gap-2.5 pl-1.5">
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${meta.iconColor}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-slate-100 truncate">
                    {n.title || n.sourceApp}
                  </span>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded uppercase font-mono ${meta.badge}`}>
                    {n.category}
                  </span>
                  {n.count > 1 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-200 font-mono">
                      ×{n.count}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5 leading-snug break-words">{n.message}</p>
                {!settings.compact && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    {n.actions?.map((act) => (
                      <button
                        key={act.label}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (act.openApp) onOpenApp(act.openApp);
                          onDismiss(n.id);
                        }}
                        className="px-2 py-0.5 rounded bg-[#367bf0]/20 border border-[#367bf0]/40 text-[#6ea8fe] hover:bg-[#367bf0]/30 text-[10px] font-medium"
                      >
                        {act.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onMuteApp(n.sourceApp);
                        onDismiss(n.id);
                      }}
                      className="ml-auto text-[10px] text-slate-500 hover:text-slate-300"
                      title={`Mute notifications from ${n.sourceApp}`}
                    >
                      Mute {n.sourceApp}
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss(n.id);
                }}
                className="p-0.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Top panel bell button with unread count & status indicator. */
export function NotificationBellButton({
  unreadCount,
  hasAlert,
  doNotDisturb,
  open,
  onClick,
}: {
  unreadCount: number;
  hasAlert: boolean;
  doNotDisturb: boolean;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Notification Center${unreadCount ? ` (${unreadCount} unread)` : ''}`}
      aria-label="Toggle Notification Center"
      className={`relative p-1 rounded border transition ${
        open
          ? 'bg-[#367bf0]/25 border-[#367bf0]/60 text-[#6ea8fe]'
          : 'bg-slate-900 border-slate-700/70 text-slate-300 hover:border-[#367bf0]/60 hover:text-[#6ea8fe]'
      }`}
    >
      {doNotDisturb ? <BellOff className="w-3.5 h-3.5 text-amber-400" /> : <Bell className="w-3.5 h-3.5" />}
      {unreadCount > 0 && (
        <span
          className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white shadow ${
            hasAlert ? 'bg-rose-500 animate-pulse' : 'bg-[#367bf0]'
          }`}
        >
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}

/** Slide-down Notification Center drawer with history, filters, app muting, and display settings. */
export function NotificationCenterDrawer({
  history,
  settings,
  onUpdateSettings,
  onToggleMuteApp,
  onMarkRead,
  onMarkAllRead,
  onRemove,
  onClearAll,
  onOpenApp,
  onClose,
}: {
  history: ZunoNotification[];
  settings: NotificationSettings;
  onUpdateSettings: (patch: Partial<NotificationSettings>) => void;
  onToggleMuteApp: (appName: string) => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onOpenApp: (appId: AppId) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'unread' | NotificationCategory>('all');
  const [showSettings, setShowSettings] = useState(false);

  const items = useMemo(() => {
    return history.filter((n) => {
      if (filter === 'all') return true;
      if (filter === 'unread') return !n.read;
      return n.category === filter;
    });
  }, [history, filter]);

  const knownApps = useMemo(() => {
    const set = new Set<string>(settings.mutedApps);
    history.forEach((n) => set.add(n.sourceApp));
    return Array.from(set).sort();
  }, [history, settings.mutedApps]);

  const toggleDesktop = async (enabled: boolean) => {
    if (enabled && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        onUpdateSettings({ desktopEnabled: false });
        return;
      }
    }
    onUpdateSettings({ desktopEnabled: enabled });
  };

  return (
    <div
      className="fixed top-10 right-2.5 z-[9650] w-[360px] sm:w-[420px] max-h-[80vh] flex flex-col rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl overflow-hidden text-slate-200"
      role="dialog"
      aria-label="Notification Center"
    >
      {/* Header */}
      <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-slate-800">
        <Bell className="w-4 h-4 text-[#6ea8fe]" />
        <span className="text-xs font-semibold">Notification Center</span>
        <span className="text-[10px] font-mono text-slate-400">
          {history.filter((n) => !n.read).length} unread
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            title="Notification Preferences"
            className={`p-1 rounded ${showSettings ? 'bg-[#367bf0]/25 text-[#6ea8fe]' : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'}`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onMarkAllRead}
            title="Mark all as read"
            className="p-1 rounded text-slate-400 hover:text-emerald-400 hover:bg-slate-800"
          >
            <CheckCheck className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClearAll}
            title="Clear all history"
            className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Notification Center"
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Settings Drawer */}
      {showSettings && (
        <div className="p-3 border-b border-slate-800 bg-slate-900/75 space-y-2.5 text-[11px] max-h-60 overflow-y-auto">
          <div className="flex items-center justify-between">
            <span className="text-slate-300">Auto-dismiss duration</span>
            <select
              value={settings.durationMs}
              onChange={(e) => onUpdateSettings({ durationMs: Number(e.target.value) })}
              className="bg-slate-950 border border-slate-700 rounded px-2 py-0.5 text-slate-200"
              aria-label="Auto-dismiss duration"
            >
              <option value={3000}>3 seconds</option>
              <option value={5000}>5 seconds</option>
              <option value={8000}>8 seconds</option>
              <option value={12000}>12 seconds</option>
              <option value={0}>Manual dismiss</option>
            </select>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-300">Pop-up position</span>
            <select
              value={settings.position}
              onChange={(e) => onUpdateSettings({ position: e.target.value as 'top-right' | 'bottom-right' })}
              className="bg-slate-950 border border-slate-700 rounded px-2 py-0.5 text-slate-200"
              aria-label="Pop-up position"
            >
              <option value="top-right">Top Right</option>
              <option value="bottom-right">Bottom Right</option>
            </select>
          </div>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Compact pop-up style</span>
            <input type="checkbox" checked={settings.compact} onChange={(e) => onUpdateSettings({ compact: e.target.checked })} />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="flex items-center gap-1.5 text-slate-300">
              {settings.soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#6ea8fe]" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
              Sound alerts
            </span>
            <input type="checkbox" checked={settings.soundEnabled} onChange={(e) => onUpdateSettings({ soundEnabled: e.target.checked })} />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Desktop browser notifications</span>
            <input type="checkbox" checked={settings.desktopEnabled} onChange={(e) => void toggleDesktop(e.target.checked)} />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Do Not Disturb (suppress all pop-ups)</span>
            <input type="checkbox" checked={settings.doNotDisturb} onChange={(e) => onUpdateSettings({ doNotDisturb: e.target.checked })} />
          </label>

          {knownApps.length > 0 && (
            <div className="pt-2 border-t border-slate-800">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1.5">Mute Specific Applications</div>
              <div className="flex flex-wrap gap-1.5">
                {knownApps.map((appName) => {
                  const muted = settings.mutedApps.includes(appName);
                  return (
                    <button
                      key={appName}
                      type="button"
                      onClick={() => onToggleMuteApp(appName)}
                      className={`px-2 py-0.5 rounded border text-[10px] transition ${
                        muted
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-400 line-through'
                          : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-[#367bf0]'
                      }`}
                    >
                      {appName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Category Filter */}
      <div className="flex items-center gap-1 px-2.5 py-1.5 border-b border-slate-800/80 overflow-x-auto text-[10px]">
        {(['all', 'unread', 'system', 'hardware', 'update', 'terminal', 'database', 'traffic', 'upload'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`px-2 py-0.5 rounded capitalize shrink-0 transition ${
              filter === f ? 'bg-[#367bf0] text-white font-semibold' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {/* History List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {!items.length ? (
          <div className="p-8 text-center text-xs text-slate-500">No notifications in this view.</div>
        ) : (
          items.map((n) => {
            const meta = LEVEL_META[n.level];
            const Icon = meta.icon;
            return (
              <div
                key={n.id}
                onClick={() => onMarkRead(n.id)}
                className={`group flex items-start gap-2.5 px-3.5 py-2.5 cursor-pointer transition ${
                  n.read ? 'opacity-70 hover:opacity-100 hover:bg-slate-900/50' : 'bg-[#367bf0]/[0.06] hover:bg-[#367bf0]/[0.12]'
                }`}
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${meta.iconColor}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-[#367bf0] shrink-0" />}
                    <span className="text-[11px] font-semibold text-slate-100 truncate">
                      {n.title || n.sourceApp}
                    </span>
                    <span className={`text-[9px] px-1 rounded uppercase font-mono ${meta.badge}`}>{n.category}</span>
                    {n.count > 1 && (
                      <span className="text-[9px] px-1 rounded-full bg-slate-800 text-slate-300 font-mono">×{n.count}</span>
                    )}
                    <span className="ml-auto text-[10px] text-slate-500 font-mono shrink-0">
                      {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5 break-words">{n.message}</p>
                  {n.actions && n.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {n.actions.map((act) => (
                        <button
                          key={act.label}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (act.openApp) onOpenApp(act.openApp);
                            onClose();
                          }}
                          className="px-2 py-0.5 rounded bg-[#367bf0]/20 border border-[#367bf0]/40 text-[#6ea8fe] text-[10px]"
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Delete notification"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(n.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-500 hover:text-rose-400"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
