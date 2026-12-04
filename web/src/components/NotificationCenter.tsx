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

export type NotificationLevel = 'success' | 'error' | 'warning' | 'info';
export type NotificationCategory = 'terminal' | 'deployment' | 'system' | 'database' | 'traffic' | 'upload' | 'action';

export interface ZunoNotificationInput {
  title?: string;
  message: string;
  level?: NotificationLevel;
  category?: NotificationCategory;
  groupKey?: string;
  durationMs?: number;
}

export interface ZunoNotification extends ZunoNotificationInput {
  id: string;
  level: NotificationLevel;
  category: NotificationCategory;
  count: number;
  read: boolean;
  createdAt: string;
}

export interface NotificationSettings {
  durationMs: number; // 0 = manual dismiss only
  soundEnabled: boolean;
  desktopEnabled: boolean;
  doNotDisturb: boolean;
}

const HISTORY_KEY = 'zuno_notifications_v1';
const SETTINGS_KEY = 'zuno_notification_settings_v1';

const DEFAULT_SETTINGS: NotificationSettings = {
  durationMs: 5000,
  soundEnabled: false,
  desktopEnabled: false,
  doNotDisturb: false,
};

/** Global helper for any Zuno app or component to emit a real-time notification. */
export function pushNotification(input: ZunoNotificationInput) {
  window.dispatchEvent(new CustomEvent('zuno:notify', { detail: input }));
}

function loadSettings(): NotificationSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<NotificationSettings>) };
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

  const dismissPopup = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    setPopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const scheduleDismiss = useCallback(
    (id: string, durationMs: number) => {
      const prevTimer = timersRef.current.get(id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);
      if (durationMs <= 0) return;
      const t = window.setTimeout(() => {
        timersRef.current.delete(id);
        setPopups((prev) => prev.filter((p) => p.id !== id));
      }, durationMs);
      timersRef.current.set(id, t);
    },
    []
  );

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
      const groupKey = input.groupKey || `${category}:${level}:${input.title || message.slice(0, 32)}`;
      const now = new Date().toISOString();
      const id = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const item: ZunoNotification = {
        id,
        title: input.title,
        message,
        level,
        category,
        groupKey,
        durationMs: input.durationMs,
        count: 1,
        read: false,
        createdAt: now,
      };

      // Group similar unread notifications in history (within last 60s)
      setHistory((prev) => {
        const idx = prev.findIndex(
          (n) =>
            !n.read &&
            n.groupKey === groupKey &&
            Date.now() - new Date(n.createdAt).getTime() < 60_000
        );
        if (idx >= 0) {
          const updated = { ...prev[idx], message, count: prev[idx].count + 1, createdAt: now };
          const next = [...prev];
          next.splice(idx, 1);
          return [updated, ...next].slice(0, 100);
        }
        return [item, ...prev].slice(0, 100);
      });

      const cfg = settingsRef.current;
      if (!cfg.doNotDisturb) {
        let popupId = id;
        setPopups((prev) => {
          const idx = prev.findIndex((p) => p.groupKey === groupKey);
          if (idx >= 0) {
            popupId = prev[idx].id;
            const updated = { ...prev[idx], message, count: prev[idx].count + 1, createdAt: now };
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
    markRead,
    markAllRead,
    removeHistory,
    clearHistory,
  };
}

/** Non-intrusive top-right pop-up stack. */
export function NotificationPopups({
  popups,
  onDismiss,
  onPause,
  onResume,
  onOpenCenter,
}: {
  popups: ZunoNotification[];
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onOpenCenter: () => void;
}) {
  if (!popups.length) return null;
  return (
    <div
      className="fixed top-11 right-3 z-[9850] w-80 sm:w-96 flex flex-col gap-2 pointer-events-none"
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
            className={`pointer-events-auto relative overflow-hidden rounded-xl bg-[#0b111e]/95 backdrop-blur-md border ${meta.border} shadow-2xl p-3 cursor-pointer transition-all`}
          >
            <div className={`absolute left-0 top-0 bottom-0 w-1 ${meta.bar}`} />
            <div className="flex items-start gap-2.5 pl-1.5">
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${meta.iconColor}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-slate-100 truncate">
                    {n.title || n.category.toUpperCase()}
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

/** Slide-down Notification Center drawer with history, filters, and settings. */
export function NotificationCenterDrawer({
  history,
  settings,
  onUpdateSettings,
  onMarkRead,
  onMarkAllRead,
  onRemove,
  onClearAll,
  onClose,
}: {
  history: ZunoNotification[];
  settings: NotificationSettings;
  onUpdateSettings: (patch: Partial<NotificationSettings>) => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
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
      className="fixed top-10 right-2.5 z-[9650] w-[360px] sm:w-[410px] max-h-[78vh] flex flex-col rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl overflow-hidden text-slate-200"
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
            title="Notification Settings"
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
        <div className="p-3 border-b border-slate-800 bg-slate-900/70 space-y-2.5 text-[11px]">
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
          <label className="flex items-center justify-between cursor-pointer">
            <span className="flex items-center gap-1.5 text-slate-300">
              {settings.soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#6ea8fe]" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
              Sound alerts
            </span>
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => onUpdateSettings({ soundEnabled: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Desktop browser notifications</span>
            <input
              type="checkbox"
              checked={settings.desktopEnabled}
              onChange={(e) => void toggleDesktop(e.target.checked)}
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Do Not Disturb (suppress pop-ups)</span>
            <input
              type="checkbox"
              checked={settings.doNotDisturb}
              onChange={(e) => onUpdateSettings({ doNotDisturb: e.target.checked })}
            />
          </label>
        </div>
      )}

      {/* Category Filter */}
      <div className="flex items-center gap-1 px-2.5 py-1.5 border-b border-slate-800/80 overflow-x-auto text-[10px]">
        {(['all', 'unread', 'terminal', 'database', 'traffic', 'upload', 'system'] as const).map((f) => (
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
                      {n.title || n.category.toUpperCase()}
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
