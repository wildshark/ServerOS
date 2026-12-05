import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Cpu, Image, Plus, Power, RotateCcw, Search, Terminal, Trash2 } from 'lucide-react';
import { api } from './api';
import { APPS, APP_MAP } from './components/AppRegistry';
import { DesktopWindow } from './components/DesktopWindow';
import { KaliApplicationsMenu, KaliDragonLogo } from './components/KaliMenu';
import { HelpModal } from './components/HelpModal';
import { ClipboardContextMenu, type ClipboardMenuState } from './components/ClipboardMenu';
import { SplitDividers, detectSnapZone, getSnapRect } from './components/SplitLayout';
import { ServerModal } from './components/ServerModal';
import { DesktopUploads, UPLOADS_DIR } from './components/DesktopUploads';
import {
  NotificationBellButton,
  NotificationCenterDrawer,
  NotificationPopups,
  useNotificationCenter,
} from './components/NotificationCenter';
import {
  DEFAULT_TASKBAR,
  DEFAULT_WALLPAPER,
  WallpaperModal,
  type TaskbarConfig,
  type TaskbarPosition,
  type WallpaperConfig,
} from './components/WallpaperModal';
import { TerminalApp } from './apps/TerminalApp';
import { FilesApp } from './apps/FilesApp';
import { DockerApp, ServicesApp } from './apps/ServicesDockerApps';
import { CronApp, LogsApp, NginxApp } from './apps/LogsCronNginxApps';
import { BrowserApp, DiskApp, PortsApp } from './apps/NetworkBrowserDiskApps';
import { GitApp, PackagesApp, SSHKeysApp, SecurityApp } from './apps/SecurityKeysPackagesGitApps';
import { MCPApp } from './apps/MCPApp';
import { S3App } from './apps/S3App';
import { AllServersApp } from './apps/AllServersApp';
import { TaskManagerApp } from './apps/TaskManagerApp';
import { VSCodeApp } from './apps/VSCodeApp';
import { NotepadApp } from './apps/NotepadApp';
import { DockerSandboxApp } from './apps/DockerSandboxApp';
import { TrafficMonitorApp } from './apps/TrafficMonitorApp';
import { DatabaseManagerApp } from './apps/DatabaseManagerApp';
import { WSLApp } from './apps/WSLApp';
import type { AppId, HelpTopic, OSWindow, ServerOverview, ServerProfile, SplitZone } from './types';

interface SavedSession {
  windows: OSWindow[];
  workspace: number;
  nextZ: number;
  focusedId: string | null;
  activeId: string | null;
}

const SESSION_KEY = 'zuno_session_v1';
const PERSIST_KEY = 'zuno_persist_session_v1';

type IconPosMap = Record<string, { x: number; y: number }>;

const DEFAULT_DESKTOP_SHORTCUTS: AppId[] = ['servers', 'services', 'terminal', 'browser', 'files'];
const DEFAULT_TASKBAR_APPS: AppId[] = ['servers', 'tasks', 'terminal', 'files'];

function getDefaultIconPositions(): IconPosMap {
  const map: IconPosMap = {};
  DEFAULT_DESKTOP_SHORTCUTS.forEach((id, idx) => {
    map[id] = { x: 20, y: 56 + idx * 100 };
  });
  let extraIdx = 0;
  APPS.forEach((app) => {
    if (map[app.id]) return;
    const col = 1 + Math.floor(extraIdx / 5);
    const row = extraIdx % 5;
    map[app.id] = { x: 20 + col * 108, y: 56 + row * 100 };
    extraIdx++;
  });
  return map;
}

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [persistSession, setPersistSession] = useState<boolean>(() =>
    loadJSON<boolean>(PERSIST_KEY, true)
  );
  const initialSession = useMemo<SavedSession | null>(() => {
    if (!loadJSON<boolean>(PERSIST_KEY, true)) return null;
    return loadJSON<SavedSession | null>(SESSION_KEY, null);
  }, []);

  const [servers, setServers] = useState<ServerProfile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialSession?.activeId ?? null);
  const [overview, setOverview] = useState<ServerOverview | null>(null);
  const [windows, setWindows] = useState<OSWindow[]>(initialSession?.windows ?? []);
  const [workspace, setWorkspace] = useState<number>(initialSession?.workspace ?? 1);
  const [nextZ, setNextZ] = useState(initialSession?.nextZ ?? 10);
  const [focusedId, setFocusedId] = useState<string | null>(initialSession?.focusedId ?? null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [kaliMenuOpen, setKaliMenuOpen] = useState(false);
  const [helpTopic, setHelpTopic] = useState<HelpTopic | null>(null);
  const [snapPreview, setSnapPreview] = useState<SplitZone | null>(null);
  const [clipMenu, setClipMenu] = useState<ClipboardMenuState | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const nc = useNotificationCenter();
  const seenTrafficAlertsRef = useRef<Set<string>>(new Set());
  const seenLogErrorsRef = useRef<Set<string>>(new Set());
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [spotlightQuery, setSpotlightQuery] = useState('');
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [wallpaper, setWallpaper] = useState<WallpaperConfig>(() =>
    loadJSON('zuno_wallpaper_v2', DEFAULT_WALLPAPER)
  );
  const [taskbar, setTaskbar] = useState<TaskbarConfig>(() =>
    loadJSON('zuno_taskbar_v1', DEFAULT_TASKBAR)
  );
  const [dockHovered, setDockHovered] = useState(false);
  const [iconPositions, setIconPositions] = useState<IconPosMap>(() => ({
    ...getDefaultIconPositions(),
    ...loadJSON<IconPosMap>('zuno_icon_positions_v2', {}),
  }));
  const [desktopShortcuts, setDesktopShortcuts] = useState<AppId[]>(() =>
    loadJSON<AppId[]>('zuno_desktop_shortcuts_v2', DEFAULT_DESKTOP_SHORTCUTS)
  );
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [dockCtxMenu, setDockCtxMenu] = useState<{ appId: AppId; x: number; y: number } | null>(null);
  const [iconCtxMenu, setIconCtxMenu] = useState<{ appId: AppId; x: number; y: number } | null>(null);
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

  const iconDragRef = useRef<{
    appId: AppId;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const updateWallpaper = (next: WallpaperConfig) => {
    setWallpaper(next);
    try {
      localStorage.setItem('zuno_wallpaper_v2', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const updateTaskbar = (next: TaskbarConfig) => {
    setTaskbar(next);
    try {
      localStorage.setItem('zuno_taskbar_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const resetIconPositions = () => {
    const defaults = getDefaultIconPositions();
    setIconPositions(defaults);
    localStorage.setItem('zuno_icon_positions_v2', JSON.stringify(defaults));
  };

  const addDesktopShortcut = (appId: AppId, dropPos?: { x: number; y: number }) => {
    setDesktopShortcuts((prev) => {
      if (prev.includes(appId)) return prev;
      const next = [...prev, appId];
      localStorage.setItem('zuno_desktop_shortcuts_v2', JSON.stringify(next));
      return next;
    });
    if (dropPos) {
      const snapped = {
        x: Math.max(8, Math.min(window.innerWidth - 96, Math.round(dropPos.x / 16) * 16)),
        y: Math.max(44, Math.min(window.innerHeight - 150, Math.round(dropPos.y / 16) * 16)),
      };
      setIconPositions((prev) => {
        const next = { ...prev, [appId]: snapped };
        localStorage.setItem('zuno_icon_positions_v2', JSON.stringify(next));
        return next;
      });
    }
  };

  const removeDesktopShortcut = (appId: AppId) => {
    setDesktopShortcuts((prev) => {
      const next = prev.filter((id) => id !== appId);
      localStorage.setItem('zuno_desktop_shortcuts_v2', JSON.stringify(next));
      return next;
    });
  };

  const refreshServers = async (autoConnectFirst = false) => {
    const list = await api.listServers();
    setServers(list || []);
    if (autoConnectFirst && list.length > 0) {
      const preferred = activeId ? list.find((s) => s.id === activeId) : null;
      const target = preferred || list.find((s) => s.connected) || list[0];
      if (!target.connected) {
        try {
          const connected = await api.connectServer(target.id);
          setActiveId(connected.id);
          setServers((prev) => prev.map((s) => (s.id === connected.id ? connected : s)));
          return;
        } catch {
          // Wait for manual connect
        }
      }
      setActiveId(target.id);
    }
  };

  useEffect(() => {
    void refreshServers(true);
    const t = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 15000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!persistSession) return;
    try {
      const payload: SavedSession = { windows, workspace, nextZ, focusedId, activeId };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [persistSession, windows, workspace, nextZ, focusedId, activeId]);

  const showToast = (msg: string) => {
    nc.notify({
      title: 'Zuno',
      message: msg,
      level: /fail|error|denied/i.test(msg) ? 'error' : 'info',
      category: 'action',
    });
  };

  useEffect(() => {
    const checkTraffic = async () => {
      try {
        const snap = await api.trafficSnapshot();
        (snap.alerts || []).forEach((al) => {
          if (!al.acknowledged && !seenTrafficAlertsRef.current.has(al.id)) {
            seenTrafficAlertsRef.current.add(al.id);
            nc.notify({
              title: `Traffic Alert · ${al.category}`,
              message: `${al.method} ${al.target} (${al.sourceIp}) — ${al.description}`,
              level: al.severity === 'critical' || al.severity === 'high' ? 'error' : 'warning',
              category: 'traffic',
              sourceApp: 'Traffic Monitor',
              groupKey: `traffic:${al.category}`,
              actions: [{ label: 'Inspect Traffic', openApp: 'traffic' }],
            });
          }
        });
      } catch {
        // ignore background poll errors
      }
    };
    const t = window.setInterval(() => void checkTraffic(), 15000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hardware devices, network, and low-battery monitoring
  useEffect(() => {
    const onOffline = () =>
      nc.notify({
        title: 'Network Disconnected',
        message: 'Internet / local network connectivity was lost.',
        level: 'error',
        category: 'system',
        sourceApp: 'Network',
        groupKey: 'net-status',
      });
    const onOnline = () =>
      nc.notify({
        title: 'Network Restored',
        message: 'Network connectivity is back online.',
        level: 'success',
        category: 'system',
        sourceApp: 'Network',
        groupKey: 'net-status',
      });
    const onDeviceChange = () =>
      nc.notify({
        title: 'Hardware Device Change',
        message: 'A peripheral or media device was connected or disconnected.',
        level: 'info',
        category: 'hardware',
        sourceApp: 'Hardware',
        groupKey: 'hw-change',
      });
    const onGamepad = (ev: Event) => {
      const gp = (ev as GamepadEvent).gamepad;
      nc.notify({
        title: ev.type === 'gamepadconnected' ? 'Device Connected' : 'Device Disconnected',
        message: gp?.id || 'External USB/HID controller',
        level: 'info',
        category: 'hardware',
        sourceApp: 'Hardware',
      });
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('gamepadconnected', onGamepad);
    window.addEventListener('gamepaddisconnected', onGamepad);
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);

    let batteryCleanup: (() => void) | undefined;
    const nav = navigator as unknown as {
      getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (t: string, cb: () => void) => void; removeEventListener: (t: string, cb: () => void) => void }>;
    };
    nav.getBattery?.().then((bat) => {
      const checkBat = () => {
        if (!bat.charging && bat.level <= 0.2) {
          nc.notify({
            title: 'Low Battery',
            message: `Battery at ${Math.round(bat.level * 100)}%. Connect power soon.`,
            level: 'warning',
            category: 'hardware',
            sourceApp: 'Power',
            groupKey: 'low-battery',
          });
        }
      };
      checkBat();
      bat.addEventListener('levelchange', checkBat);
      batteryCleanup = () => bat.removeEventListener('levelchange', checkBat);
    }).catch(() => undefined);

    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('gamepadconnected', onGamepad);
      window.removeEventListener('gamepaddisconnected', onGamepad);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
      batteryCleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightOpen((v) => !v);
        setSpotlightQuery('');
      }
      if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        setWorkspace(Number(e.key));
      }
      if (e.key === 'Escape') {
        setSpotlightOpen(false);
        setKaliMenuOpen(false);
        setNotifOpen(false);
        setHelpTopic(null);
        setClipMenu(null);
        setCtxMenu(null);
        setDockCtxMenu(null);
        setIconCtxMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeServer = useMemo(() => servers.find((s) => s.id === activeId) || null, [servers, activeId]);

  // Poll connected server logs for system errors & notify user
  useEffect(() => {
    if (!activeServer || !activeServer.connected) return;
    const scanLogs = async () => {
      try {
        const rep = await api.checkLogErrors(activeServer.id, '', 150);
        (rep.entries || []).forEach((entry) => {
          const key = `${activeServer.id}:${entry.id}`;
          if (seenLogErrorsRef.current.has(key)) return;
          seenLogErrorsRef.current.add(key);
          if (entry.severity === 'warning') return;
          nc.notify({
            title: `${entry.severity === 'critical' ? 'Critical System Error' : 'System Log Error'} (${activeServer.name})`,
            message: `[${entry.source}] ${entry.message.slice(0, 180)}`,
            level: 'error',
            category: 'system',
            sourceApp: 'System Logs',
            groupKey: `syslog:${activeServer.id}:${entry.source}`,
            actions: [{ label: 'View Logs', openApp: 'logs' }],
          });
        });
      } catch {
        // ignore transient SSH log poll errors
      }
    };
    void scanLogs();
    const t = window.setInterval(() => void scanLogs(), 20000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeServer?.id, activeServer?.connected]);

  useEffect(() => {
    if (!activeServer || !activeServer.connected) {
      setOverview(null);
      return;
    }
    void api.overview(activeServer.id).then((ov) => {
      setOverview(ov);
      const memPct = Number(ov.memTotal) > 0 ? (Number(ov.memUsed) / Number(ov.memTotal)) * 100 : 0;
      if (memPct >= 88) {
        nc.notify({
          title: `High Memory Usage (${activeServer.name})`,
          message: `RAM usage is at ${memPct.toFixed(0)}% (${ov.memUsed}/${ov.memTotal} MB).`,
          level: 'warning',
          category: 'system',
          sourceApp: 'System Health',
          groupKey: `mem:${activeServer.id}`,
          actions: [{ label: 'Open Task Manager', openApp: 'tasks' }],
        });
      }
      const diskPct = parseFloat(String(ov.diskPct || '0'));
      if (diskPct >= 90) {
        nc.notify({
          title: `Low Disk Space (${activeServer.name})`,
          message: `Root filesystem is ${ov.diskPct} full (${ov.diskUsed}/${ov.diskTotal}).`,
          level: 'warning',
          category: 'system',
          sourceApp: 'System Health',
          groupKey: `disk:${activeServer.id}`,
          actions: [{ label: 'Open Disk', openApp: 'disk' }],
        });
      }
    }).catch(() => setOverview(null));
  }, [activeServer]);

  const openApp = (appId: AppId, props?: Record<string, string>) => {
    const existing = windows.find((w) => w.appId === appId && w.workspace === workspace && (!props || appId === 'files'));
    if (existing) {
      if (props) {
        setWindows((prev) => prev.map((w) => (w.id === existing.id ? { ...w, props } : w)));
      }
      focusWin(existing.id);
      setSpotlightOpen(false);
      return;
    }
    const meta = APP_MAP[appId];
    const wsWins = windows.filter((w) => w.workspace === workspace);
    const offset = (wsWins.length % 6) * 26;
    const id = `${appId}-${Date.now()}`;
    const win: OSWindow = {
      id,
      appId,
      title: meta.title,
      workspace,
      x: 96 + offset,
      y: 64 + offset,
      width: Math.min(meta.defaultSize.w, window.innerWidth - 40),
      height: Math.min(meta.defaultSize.h, window.innerHeight - 140),
      zIndex: nextZ,
      minimized: false,
      maximized: false,
      props,
    };
    setWindows((prev) => [...prev, win]);
    setFocusedId(id);
    setNextZ((z) => z + 1);
    setSpotlightOpen(false);
  };

  const focusWin = (id: string) => {
    setWindows((prev) => {
      if (nextZ >= 5000) {
        const sorted = [...prev].sort((a, b) => a.zIndex - b.zIndex);
        const map = new Map<string, number>();
        let z = 10;
        for (const w of sorted) {
          if (w.id !== id) map.set(w.id, z++);
        }
        map.set(id, z);
        setNextZ(z + 1);
        return prev.map((w) => ({
          ...w,
          minimized: w.id === id ? false : w.minimized,
          zIndex: map.get(w.id) ?? 10,
        }));
      }
      return prev.map((w) => (w.id === id ? { ...w, minimized: false, zIndex: nextZ } : w));
    });
    setFocusedId(id);
    if (nextZ < 5000) setNextZ((z) => z + 1);
  };

  const switchServer = async (id: string) => {
    const target = servers.find((s) => s.id === id);
    if (!target) return;
    if (!target.connected) {
      const conn = await api.connectServer(id);
      setServers((prev) => prev.map((s) => (s.id === id ? conn : s)));
    }
    setActiveId(id);
    setWindows([]);
  };

  const disconnectActive = async () => {
    if (!activeServer) return;
    await api.disconnectServer(activeServer.id);
    setServers((prev) => prev.map((s) => (s.id === activeServer.id ? { ...s, connected: false } : s)));
    setWindows([]);
  };

  const renderApp = (win: OSWindow) => {
    if (win.appId === 'servers') {
      return (
        <AllServersApp
          servers={servers}
          activeId={activeId}
          onSelectServer={(id) => void switchServer(id)}
          onServersChanged={() => refreshServers(false)}
        />
      );
    }
    if (win.appId === 's3') {
      return <S3App />;
    }
    if (win.appId === 'dbmanager') {
      return <DatabaseManagerApp />;
    }
    if (win.appId === 'wsl') {
      return <WSLApp />;
    }
    if (win.appId === 'tasks') {
      return (
        <TaskManagerApp
          serverId={activeServer?.connected ? activeServer.id : null}
          windows={windows}
          focusedId={focusedId}
          onFocusWindow={(w) => {
            setWorkspace(w.workspace);
            focusWin(w.id);
          }}
          onCloseWindow={(winId) => setWindows((prev) => prev.filter((w) => w.id !== winId))}
        />
      );
    }
    if (win.appId === 'browser') {
      return <BrowserApp serverId={activeServer?.connected ? activeServer.id : null} initialUrl={win.props?.url} />;
    }
    if (win.appId === 'traffic') {
      return <TrafficMonitorApp serverId={activeServer?.connected ? activeServer.id : null} />;
    }
    if (win.appId === 'vscode') {
      return <VSCodeApp serverId={activeServer?.connected ? activeServer.id : null} />;
    }
    if (win.appId === 'vscodeweb') {
      return <BrowserApp serverId={activeServer?.connected ? activeServer.id : null} initialUrl="https://vscode.dev/" />;
    }
    if (win.appId === 'notepad') {
      return <NotepadApp serverId={activeServer?.connected ? activeServer.id : null} />;
    }
    if (win.appId === 'mcp') {
      return <MCPApp serverId={activeServer?.connected ? activeServer.id : null} onOpenTerminal={() => openApp('terminal')} />;
    }
    if (win.appId === 'dockersandbox') {
      return <DockerSandboxApp serverId={activeServer?.connected ? activeServer.id : null} />;
    }
    if (!activeServer || !activeServer.connected) {
      return <div className="p-6 text-xs text-slate-400">Connect to a server to use this app.</div>;
    }
    const sid = activeServer.id;
    switch (win.appId) {
      case 'terminal':
        return <TerminalApp serverId={sid} />;
      case 'files':
        return <FilesApp serverId={sid} initialPath={win.props?.path} initialFile={win.props?.file} />;
      case 'services':
        return <ServicesApp serverId={sid} />;
      case 'docker':
        return <DockerApp serverId={sid} />;
      case 'logs':
        return <LogsApp serverId={sid} />;
      case 'cron':
        return <CronApp serverId={sid} />;
      case 'nginx':
        return <NginxApp serverId={sid} />;
      case 'ports':
        return <PortsApp serverId={sid} onOpenBrowser={(url) => openApp('browser', { url })} />;
      case 'disk':
        return <DiskApp serverId={sid} />;
      case 'security':
        return <SecurityApp serverId={sid} />;
      case 'sshkeys':
        return <SSHKeysApp serverId={sid} />;
      case 'packages':
        return <PackagesApp serverId={sid} />;
      case 'git':
        return <GitApp serverId={sid} />;
    }
  };

  const wallpaperClass =
    wallpaper.preset === 'kali-crimson'
      ? 'kali-wallpaper-crimson'
      : wallpaper.preset === 'matrix'
      ? 'kali-wallpaper-matrix'
      : wallpaper.preset === 'aurora'
      ? 'kali-wallpaper-aurora'
      : wallpaper.preset === 'obsidian'
      ? 'kali-wallpaper-obsidian'
      : 'kali-wallpaper';

  const workspaceWindows = windows.filter((w) => w.workspace === workspace);
  const spotlightApps = APPS.filter(
    (a) =>
      a.title.toLowerCase().includes(spotlightQuery.toLowerCase()) ||
      a.description.toLowerCase().includes(spotlightQuery.toLowerCase())
  );

  return (
    <div
      className={`relative w-screen h-screen overflow-hidden select-none ${wallpaper.preset === 'custom' ? 'bg-[#070b14]' : wallpaperClass}`}
      style={
        wallpaper.preset === 'custom' && wallpaper.customUrl
          ? {
              backgroundImage: `url(${wallpaper.customUrl})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }
          : undefined
      }
      onClick={() => {
        setCtxMenu(null);
        setDockCtxMenu(null);
        setIconCtxMenu(null);
        setClipMenu(null);
      }}
      onContextMenu={(e) => {
        const target = e.target as HTMLElement;
        // Let Monaco Editor handle its own rich Cut/Copy/Paste context menu
        if (target.closest('.monaco-editor')) return;

        const inputEl =
          (target.closest('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null) ||
          (target.closest('.xterm')?.querySelector('textarea.xterm-helper-textarea') as HTMLTextAreaElement | null);
        const inWindow = Boolean(target.closest('[data-zuno-window], [role="dialog"]'));
        const selectedText = window.getSelection()?.toString() ?? '';

        if (inputEl || selectedText || inWindow) {
          if (target.closest('button, select') && !selectedText) return;
          e.preventDefault();
          e.stopPropagation();
          setCtxMenu(null);
          setDockCtxMenu(null);
          setIconCtxMenu(null);
          setClipMenu({
            x: Math.min(e.clientX, window.innerWidth - 200),
            y: Math.min(e.clientY, window.innerHeight - 160),
            selectedText,
            targetEl: inputEl,
            isEditable: Boolean(inputEl && !inputEl.readOnly && !inputEl.disabled),
          });
          return;
        }

        if (target.closest('button, select, header, nav')) return;
        e.preventDefault();
        setClipMenu(null);
        setCtxMenu({ x: Math.min(e.clientX, window.innerWidth - 210), y: Math.min(e.clientY, window.innerHeight - 130) });
      }}
    >
      {/* Dim overlay for readability on custom wallpapers */}
      <div
        className="pointer-events-none fixed inset-0 bg-black transition-opacity"
        style={{ opacity: wallpaper.preset === 'custom' ? wallpaper.dimOpacity / 100 : 0 }}
      />

      {/* Kali Dragon Center Watermark */}
      {wallpaper.showDragon && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
          <KaliDragonLogo className="w-72 h-72 text-[#367bf0]/[0.08] kali-dragon-glow" />
        </div>
      )}

      {/* Kali Xfce Top Panel */}
      <header className="fixed top-0 inset-x-0 h-9 z-[9000] px-2.5 flex items-center justify-between bg-[#070b14]/90 backdrop-blur-md border-b border-[#367bf0]/25 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setKaliMenuOpen((v) => !v)}
            className={`flex items-center gap-1.5 px-2 py-1 rounded font-semibold transition ${
              kaliMenuOpen
                ? 'bg-[#367bf0]/25 text-[#6ea8fe] border border-[#367bf0]/40'
                : 'text-[#6ea8fe] hover:bg-[#367bf0]/15'
            }`}
          >
            <KaliDragonLogo className="w-4 h-4 text-[#367bf0]" />
            <span>Applications</span>
          </button>

          {/* 4 Virtual Workspaces */}
          <div className="hidden sm:flex items-center gap-0.5 bg-slate-900/90 border border-slate-800 rounded p-0.5">
            {[1, 2, 3, 4].map((ws) => {
              const hasWin = windows.some((w) => w.workspace === ws);
              return (
                <button
                  key={ws}
                  onClick={() => setWorkspace(ws)}
                  className={`relative px-2 py-0.5 rounded font-mono text-[11px] transition ${
                    workspace === ws
                      ? 'bg-[#367bf0] text-white font-semibold'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {ws}
                  {hasWin && workspace !== ws && (
                    <span className="absolute top-0.5 right-0.5 w-1 h-1 rounded-full bg-[#00d4ff]" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="h-4 w-px bg-slate-800" />

          {/* Active Workspace Window Taskbar */}
          <div className="hidden lg:flex items-center gap-1 overflow-x-auto max-w-xs">
            {workspaceWindows.map((w) => (
              <button
                key={w.id}
                onClick={() => focusWin(w.id)}
                className={`px-2 py-0.5 rounded text-[11px] truncate max-w-[110px] border transition ${
                  focusedId === w.id && !w.minimized
                    ? 'bg-[#367bf0]/20 border-[#367bf0]/50 text-[#6ea8fe]'
                    : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {APP_MAP[w.appId].shortTitle}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-slate-300 shrink-0">
          <select
            value={activeId || ''}
            onChange={(e) => void switchServer(e.target.value)}
            className="bg-slate-900 border border-slate-700/80 rounded px-2 py-0.5 text-slate-200 focus:outline-none focus:border-[#367bf0]"
          >
            {servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.connected ? '● ' : '○ '}
                {s.name} ({s.username}@{s.host})
              </option>
            ))}
          </select>

          <button
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#367bf0]/15 text-[#6ea8fe] hover:bg-[#367bf0]/25 border border-[#367bf0]/35"
          >
            <Plus className="w-3.5 h-3.5" /> Add SSH
          </button>

          {activeServer?.connected && (
            <button
              onClick={() => void disconnectActive()}
              className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400"
              title="Disconnect SSH"
            >
              <Power className="w-3.5 h-3.5" />
            </button>
          )}

          {overview && (
            <div className="hidden xl:flex items-center gap-2.5 font-mono text-[11px] text-slate-400 pl-1 border-l border-slate-800">
              <span className="flex items-center gap-1 text-[#00d4ff]">
                <Activity className="w-3 h-3" /> {overview.load}
              </span>
              <span className="flex items-center gap-1">
                <Cpu className="w-3 h-3 text-[#367bf0]" /> {overview.cpuCores}c • {overview.memUsed}/{overview.memTotal}MB
              </span>
            </div>
          )}

          <button
            onClick={() => setWallpaperOpen(true)}
            className="p-1 rounded bg-slate-900 border border-slate-700/70 text-slate-300 hover:border-[#367bf0]/60 hover:text-[#6ea8fe]"
            title="Change Wallpaper & Desktop"
          >
            <Image className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setSpotlightOpen(true)}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-700/70 text-slate-300 hover:border-[#367bf0]/60"
            title="Quick Launcher (Ctrl+K)"
          >
            <Search className="w-3 h-3" />
            <kbd className="text-[10px] text-slate-500">^K</kbd>
          </button>
          <NotificationBellButton
            unreadCount={nc.unreadCount}
            hasAlert={nc.hasUnreadAlert}
            doNotDisturb={nc.settings.doNotDisturb}
            open={notifOpen}
            onClick={() => setNotifOpen((v) => !v)}
          />
          <span className="font-mono text-slate-200 pl-1">{clock}</span>
        </div>
      </header>

      {/* Draggable Desktop Shortcuts (Created from Taskbar) */}
      <main
        className="relative w-full h-full z-10"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-zuno-app')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          const appId = e.dataTransfer.getData('application/x-zuno-app') as AppId;
          if (appId && APP_MAP[appId]) {
            e.preventDefault();
            addDesktopShortcut(appId, { x: e.clientX - 48, y: e.clientY - 40 });
          }
        }}
      >
        {desktopShortcuts.map((appId, idx) => {
          const app = APP_MAP[appId];
          if (!app) return null;
          const Icon = app.icon;
          const pos = iconPositions[app.id] || {
            x: 24 + (idx % 7) * 108,
            y: 56 + Math.floor(idx / 7) * 104,
          };
          return (
            <div
              key={app.id}
              style={{ left: pos.x, top: pos.y }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setCtxMenu(null);
                setDockCtxMenu(null);
                setIconCtxMenu({
                  appId: app.id,
                  x: Math.min(e.clientX, window.innerWidth - 190),
                  y: Math.min(e.clientY, window.innerHeight - 100),
                });
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || (e.target as HTMLElement).closest('[data-remove-shortcut]')) return;
                iconDragRef.current = {
                  appId: app.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pos.x,
                  origY: pos.y,
                  moved: false,
                };
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const drag = iconDragRef.current;
                if (!drag || drag.appId !== app.id) return;
                const dx = e.clientX - drag.startX;
                const dy = e.clientY - drag.startY;
                if (Math.abs(dx) >= 6 || Math.abs(dy) >= 6) {
                  drag.moved = true;
                }
                if (drag.moved) {
                  const nx = Math.max(8, Math.min(window.innerWidth - 96, drag.origX + dx));
                  const ny = Math.max(44, Math.min(window.innerHeight - 150, drag.origY + dy));
                  setIconPositions((prev) => ({ ...prev, [app.id]: { x: nx, y: ny } }));
                }
              }}
              onPointerUp={() => {
                const drag = iconDragRef.current;
                if (!drag || drag.appId !== app.id) return;
                iconDragRef.current = null;
                if (drag.moved) {
                  setIconPositions((prev) => {
                    const cur = prev[app.id] || pos;
                    const snapped = {
                      x: Math.round(cur.x / 16) * 16,
                      y: Math.round(cur.y / 16) * 16,
                    };
                    const next = { ...prev, [app.id]: snapped };
                    localStorage.setItem('zuno_icon_positions_v2', JSON.stringify(next));
                    return next;
                  });
                } else {
                  openApp(app.id);
                }
              }}
              className="fixed w-24 group flex flex-col items-center gap-1.5 p-2.5 rounded-xl hover:bg-[#367bf0]/20 border border-transparent hover:border-[#367bf0]/40 transition-colors cursor-grab active:cursor-grabbing"
            >
              <button
                data-remove-shortcut
                type="button"
                title="Remove shortcut from desktop"
                onClick={(e) => {
                  e.stopPropagation();
                  removeDesktopShortcut(app.id);
                }}
                className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 w-4 h-4 rounded-full bg-rose-500/90 hover:bg-rose-400 text-white text-[10px] leading-none flex items-center justify-center transition-opacity"
              >
                ×
              </button>
              <div className="w-12 h-12 rounded-2xl bg-[#0b111e]/90 border border-slate-700/70 shadow-lg flex items-center justify-center group-hover:scale-105 group-hover:border-[#367bf0]/60 transition">
                <Icon className={`w-6 h-6 ${app.color}`} />
              </div>
              <span className="text-xs font-medium text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] text-center leading-tight">
                {app.shortTitle}
              </span>
            </div>
          );
        })}

        <DesktopUploads
          serverId={activeServer?.connected ? activeServer.id : null}
          onOpenEntry={(entry) => {
            if (entry.isDir) {
              openApp('files', { path: entry.path });
            } else {
              openApp('files', { path: UPLOADS_DIR, file: entry.path });
            }
          }}
          onNotify={showToast}
        />

        {activeServer && !activeServer.connected && (
          <div className="fixed bottom-20 left-6 max-w-md p-4 rounded-xl bg-[#0b111e]/90 border border-[#367bf0]/40 text-xs">
            <div className="font-semibold text-[#6ea8fe] mb-1">Server Disconnected</div>
            <p className="text-slate-400 mb-3">
              Reconnect to <span className="font-mono text-slate-200">{activeServer.name}</span> over plain SSH to launch apps.
            </p>
            <button
              onClick={() => void switchServer(activeServer.id)}
              className="px-3 py-1.5 rounded bg-[#367bf0] text-white font-semibold hover:bg-[#2563eb]"
            >
              Connect SSH
            </button>
          </div>
        )}
      </main>

      {/* Snap Preview Overlay when dragging window to edge/corner */}
      {snapPreview && (
        <div
          style={(() => {
            const r = getSnapRect(snapPreview, taskbar);
            return { left: r.x, top: r.y, width: r.width, height: r.height };
          })()}
          className="fixed z-[5400] rounded-xl border-2 border-[#367bf0] bg-[#367bf0]/15 backdrop-blur-sm pointer-events-none transition-all duration-100"
        />
      )}

      {/* Open OS Windows across all Virtual Desktops (kept mounted so background sessions stay alive) */}
      {windows.map((win) => (
        <DesktopWindow
          key={win.id}
          win={win}
          focused={focusedId === win.id}
          hidden={win.workspace !== workspace}
          taskbar={taskbar}
          onFocus={() => focusWin(win.id)}
          onClose={() => setWindows((prev) => prev.filter((w) => w.id !== win.id))}
          onMinimize={() => setWindows((prev) => prev.map((w) => (w.id === win.id ? { ...w, minimized: true } : w)))}
          onToggleMax={() =>
            setWindows((prev) =>
              prev.map((w) => (w.id === win.id ? { ...w, maximized: !w.maximized, splitZone: null } : w))
            )
          }
          onMove={(x, y, clientX, clientY) => {
            setSnapPreview(detectSnapZone(clientX, clientY));
            setWindows((prev) =>
              prev.map((w) => (w.id === win.id ? { ...w, x, y, splitZone: null } : w))
            );
          }}
          onDragEnd={(clientX, clientY) => {
            const zone = detectSnapZone(clientX, clientY);
            setSnapPreview(null);
            if (zone) {
              const rect = getSnapRect(zone, taskbar);
              setWindows((prev) =>
                prev.map((w) =>
                  w.id === win.id
                    ? { ...w, x: rect.x, y: rect.y, width: rect.width, height: rect.height, splitZone: zone }
                    : w
                )
              );
            }
          }}
          onResize={(x, y, width, height) =>
            setWindows((prev) =>
              prev.map((w) => (w.id === win.id ? { ...w, x, y, width, height } : w))
            )
          }
        >
          {renderApp(win)}
        </DesktopWindow>
      ))}

      {/* Interactive Split-Window Dividers */}
      <SplitDividers windows={windows} workspace={workspace} onUpdateWindows={setWindows} />

      {/* Auto-Hide Edge Trigger */}
      {taskbar.autoHide && !dockHovered && (
        <div
          onMouseEnter={() => setDockHovered(true)}
          className={`fixed z-[9000] ${
            taskbar.position === 'bottom'
              ? 'bottom-0 inset-x-16 h-3 cursor-pointer'
              : taskbar.position === 'left'
              ? 'left-0 top-12 bottom-4 w-3 cursor-pointer'
              : 'right-0 top-12 bottom-4 w-3 cursor-pointer'
          }`}
        >
          <div
            className={`mx-auto my-auto rounded-full bg-[#367bf0]/60 ${
              taskbar.position === 'bottom' ? 'w-24 h-1 mt-1.5' : 'w-1 h-24 mt-[35vh] mx-auto'
            }`}
          />
        </div>
      )}

      {/* Configurable Kali Dock / Taskbar (Bottom, Left, or Right + Auto-Hide) */}
      <nav
        onMouseEnter={() => setDockHovered(true)}
        onMouseLeave={() => setDockHovered(false)}
        className={`fixed z-[9000] flex items-center gap-1.5 p-2 rounded-2xl bg-[#070b14]/90 backdrop-blur-xl border border-[#367bf0]/30 shadow-2xl transition-transform duration-200 ${
          taskbar.position === 'bottom'
            ? 'bottom-2.5 left-1/2 -translate-x-1/2 flex-row max-w-[96vw] overflow-x-auto'
            : taskbar.position === 'left'
            ? 'left-2.5 top-[calc(50%+18px)] -translate-y-1/2 flex-col max-h-[calc(100vh-70px)] overflow-y-auto'
            : 'right-2.5 top-[calc(50%+18px)] -translate-y-1/2 flex-col max-h-[calc(100vh-70px)] overflow-y-auto'
        } ${
          taskbar.autoHide && !dockHovered
            ? taskbar.position === 'bottom'
              ? 'translate-y-[calc(100%+20px)] pointer-events-none'
              : taskbar.position === 'left'
              ? '-translate-x-[calc(100%+20px)] pointer-events-none'
              : 'translate-x-[calc(100%+20px)] pointer-events-none'
            : ''
        }`}
      >
        {[
          ...DEFAULT_TASKBAR_APPS.map((id) => APP_MAP[id]),
          ...APPS.filter((a) => !DEFAULT_TASKBAR_APPS.includes(a.id) && workspaceWindows.some((w) => w.appId === a.id)),
        ].map((app) => {
          const Icon = app.icon;
          const appWins = workspaceWindows.filter((w) => w.appId === app.id);
          const isOpen = appWins.length > 0;
          const isAllMinimized = isOpen && appWins.every((w) => w.minimized);
          return (
            <button
              key={app.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-zuno-app', app.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setCtxMenu(null);
                setIconCtxMenu(null);
                setDockCtxMenu({
                  appId: app.id,
                  x: Math.min(e.clientX, window.innerWidth - 220),
                  y: Math.min(e.clientY, window.innerHeight - 100),
                });
              }}
              onClick={() => openApp(app.id)}
              title={`${app.title} — Drag or right-click to create desktop shortcut`}
              className={`relative p-2 rounded-xl hover:bg-[#367bf0]/20 hover:scale-110 transition shrink-0 ${
                isOpen ? 'bg-[#367bf0]/10' : ''
              }`}
            >
              <Icon className={`w-5 h-5 ${app.color} ${isAllMinimized ? 'opacity-70' : ''}`} />
              {isOpen && (
                <span
                  className={`absolute rounded-full ${isAllMinimized ? 'bg-amber-400' : 'bg-[#367bf0]'} ${
                    taskbar.position === 'bottom'
                      ? 'bottom-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5'
                      : taskbar.position === 'left'
                      ? 'left-0.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5'
                      : 'right-0.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5'
                  }`}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Taskbar App Context Menu (Create / Remove Desktop Shortcut) */}
      {dockCtxMenu && (
        <div
          style={{ left: dockCtxMenu.x, top: dockCtxMenu.y }}
          className="fixed z-[9600] w-52 rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl py-1 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1 text-[11px] font-semibold text-[#6ea8fe] border-b border-slate-800">
            {APP_MAP[dockCtxMenu.appId].title}
          </div>
          <button
            onClick={() => {
              const id = dockCtxMenu.appId;
              setDockCtxMenu(null);
              openApp(id);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            Open {APP_MAP[dockCtxMenu.appId].shortTitle}
          </button>
          {desktopShortcuts.includes(dockCtxMenu.appId) ? (
            <button
              onClick={() => {
                removeDesktopShortcut(dockCtxMenu.appId);
                setDockCtxMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-left text-rose-300 hover:bg-rose-500/20"
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove Desktop Shortcut
            </button>
          ) : (
            <button
              onClick={() => {
                addDesktopShortcut(dockCtxMenu.appId);
                setDockCtxMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-left text-emerald-300 hover:bg-[#367bf0]/20"
            >
              <Plus className="w-3.5 h-3.5" /> Create Desktop Shortcut
            </button>
          )}
        </div>
      )}

      {/* Desktop Shortcut Context Menu (Remove Shortcut) */}
      {iconCtxMenu && (
        <div
          style={{ left: iconCtxMenu.x, top: iconCtxMenu.y }}
          className="fixed z-[9600] w-48 rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl py-1 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              const id = iconCtxMenu.appId;
              setIconCtxMenu(null);
              openApp(id);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            Open {APP_MAP[iconCtxMenu.appId].shortTitle}
          </button>
          <button
            onClick={() => {
              removeDesktopShortcut(iconCtxMenu.appId);
              setIconCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="w-3.5 h-3.5" /> Remove Shortcut
          </button>
        </div>
      )}

      {/* Desktop Right-Click Context Menu */}
      {ctxMenu && (
        <div
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          className="fixed z-[9600] w-56 rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl py-1 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setCtxMenu(null);
              setWallpaperOpen(true);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <Image className="w-3.5 h-3.5 text-[#00d4ff]" /> Change Wallpaper &amp; Dock...
          </button>
          <div className="px-3 py-1.5 border-y border-slate-800/80 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Taskbar Position</div>
            <div className="flex gap-1">
              {(['bottom', 'left', 'right'] as TaskbarPosition[]).map((pos) => (
                <button
                  key={pos}
                  onClick={() => updateTaskbar({ ...taskbar, position: pos })}
                  className={`flex-1 py-1 rounded capitalize text-[11px] ${
                    taskbar.position === pos
                      ? 'bg-[#367bf0] text-white font-semibold'
                      : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {pos}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={taskbar.autoHide}
                onChange={(e) => updateTaskbar({ ...taskbar, autoHide: e.target.checked })}
              />
              Auto-hide Taskbar
            </label>
          </div>
          <button
            onClick={() => {
              setCtxMenu(null);
              resetIconPositions();
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" /> Reset Icon Positions
          </button>
          <button
            onClick={() => {
              setCtxMenu(null);
              openApp('terminal');
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <Terminal className="w-3.5 h-3.5 text-emerald-400" /> Open Terminal
          </button>
        </div>
      )}

      {kaliMenuOpen && (
        <KaliApplicationsMenu
          onLaunch={(id) => openApp(id)}
          onOpenHelp={(topic) => setHelpTopic(topic)}
          onClose={() => setKaliMenuOpen(false)}
        />
      )}

      {helpTopic && (
        <HelpModal
          topic={helpTopic}
          persistSession={persistSession}
          onTogglePersistSession={(next) => {
            setPersistSession(next);
            try {
              localStorage.setItem(PERSIST_KEY, JSON.stringify(next));
              if (!next) localStorage.removeItem(SESSION_KEY);
            } catch {
              // ignore storage errors
            }
          }}
          onClearSession={() => {
            setWindows([]);
            setWorkspace(1);
            setFocusedId(null);
            try {
              localStorage.removeItem(SESSION_KEY);
            } catch {
              // ignore
            }
            showToast('Saved session cleared');
          }}
          onOpenAppearance={() => setWallpaperOpen(true)}
          onChangeTopic={(topic) => setHelpTopic(topic)}
          onClose={() => setHelpTopic(null)}
        />
      )}

      {clipMenu && (
        <ClipboardContextMenu
          state={clipMenu}
          onNotify={showToast}
          onClose={() => setClipMenu(null)}
        />
      )}

      <NotificationPopups
        popups={nc.popups}
        settings={nc.settings}
        onDismiss={nc.dismissPopup}
        onPause={nc.pausePopup}
        onResume={nc.resumePopup}
        onOpenCenter={() => setNotifOpen(true)}
        onOpenApp={(appId) => openApp(appId)}
        onMuteApp={nc.toggleMuteApp}
      />

      {notifOpen && (
        <NotificationCenterDrawer
          history={nc.history}
          settings={nc.settings}
          onUpdateSettings={nc.updateSettings}
          onToggleMuteApp={nc.toggleMuteApp}
          onMarkRead={nc.markRead}
          onMarkAllRead={nc.markAllRead}
          onRemove={nc.removeHistory}
          onClearAll={nc.clearHistory}
          onOpenApp={(appId) => openApp(appId)}
          onClose={() => setNotifOpen(false)}
        />
      )}

      {wallpaperOpen && (
        <WallpaperModal
          config={wallpaper}
          taskbar={taskbar}
          onChange={updateWallpaper}
          onChangeTaskbar={updateTaskbar}
          onResetIcons={resetIconPositions}
          onClose={() => setWallpaperOpen(false)}
        />
      )}

      {/* Spotlight Launcher */}
      {spotlightOpen && (
        <div
          className="fixed inset-0 z-[9500] bg-black/50 backdrop-blur-sm flex items-start justify-center pt-24 p-4"
          onClick={() => setSpotlightOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0b111e] border border-[#367bf0]/40 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-3.5 py-3 border-b border-slate-800">
              <Search className="w-4 h-4 text-[#367bf0]" />
              <input
                autoFocus
                value={spotlightQuery}
                onChange={(e) => setSpotlightQuery(e.target.value)}
                placeholder="Launch Zuno app..."
                className="flex-1 bg-transparent text-sm text-slate-100 focus:outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/60">
              {spotlightApps.map((app) => {
                const Icon = app.icon;
                return (
                  <button
                    key={app.id}
                    onClick={() => openApp(app.id)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-[#367bf0]/15"
                  >
                    <Icon className={`w-4 h-4 ${app.color}`} />
                    <div>
                      <div className="text-xs font-medium text-slate-100">{app.title}</div>
                      <div className="text-[11px] text-slate-400">{app.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showAddModal && (
        <ServerModal
          onClose={() => setShowAddModal(false)}
          onConnected={(profile) => {
            setShowAddModal(false);
            setServers((prev) => [...prev.filter((s) => s.id !== profile.id), profile]);
            setActiveId(profile.id);
            setWindows([]);
          }}
        />
      )}
    </div>
  );
}
