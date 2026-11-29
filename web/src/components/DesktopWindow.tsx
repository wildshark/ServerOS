import { useRef, type ReactNode } from 'react';
import { Maximize2, Minimize2, Minus, X } from 'lucide-react';
import type { OSWindow } from '../types';
import { APP_MAP } from './AppRegistry';
import type { TaskbarConfig } from './WallpaperModal';

interface Props {
  win: OSWindow;
  focused: boolean;
  taskbar?: TaskbarConfig;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMax: () => void;
  onMove: (x: number, y: number) => void;
  children: ReactNode;
}

export function DesktopWindow({
  win,
  focused,
  taskbar,
  onFocus,
  onClose,
  onMinimize,
  onToggleMax,
  onMove,
  children,
}: Props) {
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const meta = APP_MAP[win.appId];
  const Icon = meta.icon;

  if (win.minimized) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    if (win.maximized) return;
    if ((e.target as HTMLElement).closest('button')) return;
    onFocus();
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: win.x, origY: win.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    onMove(Math.max(0, dragRef.current.origX + dx), Math.max(36, dragRef.current.origY + dy));
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const maxStyle = (() => {
    const pinned = taskbar && !taskbar.autoHide;
    const left = pinned && taskbar.position === 'left' ? 72 : 8;
    const right = pinned && taskbar.position === 'right' ? 72 : 8;
    const bottom = pinned && taskbar.position === 'bottom' ? 72 : 12;
    return {
      left,
      top: 44,
      width: `calc(100vw - ${left + right}px)`,
      height: `calc(100vh - ${44 + bottom}px)`,
      zIndex: win.zIndex,
    };
  })();

  const style = win.maximized
    ? maxStyle
    : { left: win.x, top: win.y, width: win.width, height: win.height, zIndex: win.zIndex };

  return (
    <div
      onMouseDown={onFocus}
      style={style}
      className={`fixed flex flex-col rounded-xl overflow-hidden backdrop-blur-xl transition-shadow ${
        focused
          ? 'bg-[#0b111e]/95 border border-[#367bf0]/55 shadow-2xl shadow-black/80'
          : 'bg-[#0b111e]/85 border border-slate-700/70 shadow-xl shadow-black/50'
      }`}
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onToggleMax}
        className={`flex items-center justify-between px-3 py-2 border-b select-none cursor-grab active:cursor-grabbing ${
          focused ? 'bg-[#091224]/95 border-[#367bf0]/30' : 'bg-slate-950/80 border-slate-800/80'
        }`}
      >
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 mr-2">
            <button onClick={onClose} className="w-3 h-3 rounded-full bg-rose-500 hover:bg-rose-400 flex items-center justify-center group">
              <X className="w-2 h-2 text-slate-950 opacity-0 group-hover:opacity-100" />
            </button>
            <button onClick={onMinimize} className="w-3 h-3 rounded-full bg-amber-400 hover:bg-amber-300 flex items-center justify-center group">
              <Minus className="w-2 h-2 text-slate-950 opacity-0 group-hover:opacity-100" />
            </button>
            <button onClick={onToggleMax} className="w-3 h-3 rounded-full bg-emerald-500 hover:bg-emerald-400 flex items-center justify-center group">
              {win.maximized ? (
                <Minimize2 className="w-2 h-2 text-slate-950 opacity-0 group-hover:opacity-100" />
              ) : (
                <Maximize2 className="w-2 h-2 text-slate-950 opacity-0 group-hover:opacity-100" />
              )}
            </button>
          </div>
          <Icon className={`w-4 h-4 ${meta.color}`} />
          <span className="text-xs font-medium text-slate-100">{win.title}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#367bf0]/15 text-[#6ea8fe]">WS {win.workspace}</span>
          <span className="text-[11px] font-mono text-slate-500">{meta.shortTitle}</span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
