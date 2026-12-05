import { useRef, type ReactNode } from 'react';
import { Maximize2, Minimize2, Minus, X } from 'lucide-react';
import type { OSWindow } from '../types';
import { APP_MAP } from './AppRegistry';
import type { TaskbarConfig } from './WallpaperModal';

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const MIN_WIDTH = 320;
const MIN_HEIGHT = 220;
const TOP_BAR_HEIGHT = 36;

interface Props {
  win: OSWindow;
  focused: boolean;
  hidden?: boolean;
  taskbar?: TaskbarConfig;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMax: () => void;
  onMove: (x: number, y: number, clientX: number, clientY: number) => void;
  onDragEnd?: (clientX: number, clientY: number) => void;
  onResize: (x: number, y: number, width: number, height: number) => void;
  children: ReactNode;
}

export function DesktopWindow({
  win,
  focused,
  hidden = false,
  taskbar,
  onFocus,
  onClose,
  onMinimize,
  onToggleMax,
  onMove,
  onDragEnd,
  onResize,
  children,
}: Props) {
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{
    dir: ResizeDir;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const meta = APP_MAP[win.appId];
  const Icon = meta.icon;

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
    onMove(
      Math.max(0, dragRef.current.origX + dx),
      Math.max(TOP_BAR_HEIGHT, dragRef.current.origY + dy),
      e.clientX,
      e.clientY
    );
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    onDragEnd?.(e.clientX, e.clientY);
  };

  const startResize = (dir: ResizeDir) => (e: React.PointerEvent) => {
    if (win.maximized) return;
    e.stopPropagation();
    onFocus();
    resizeRef.current = {
      dir,
      startX: e.clientX,
      startY: e.clientY,
      origX: win.x,
      origY: win.y,
      origW: win.width,
      origH: win.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const moveResize = (e: React.PointerEvent) => {
    const r = resizeRef.current;
    if (!r) return;
    const dx = e.clientX - r.startX;
    const dy = e.clientY - r.startY;

    let nx = r.origX;
    let ny = r.origY;
    let nw = r.origW;
    let nh = r.origH;

    if (r.dir.includes('e')) {
      nw = Math.max(MIN_WIDTH, r.origW + dx);
    }
    if (r.dir.includes('s')) {
      nh = Math.max(MIN_HEIGHT, r.origH + dy);
    }
    if (r.dir.includes('w')) {
      const candidateW = r.origW - dx;
      if (candidateW >= MIN_WIDTH) {
        const candidateX = r.origX + dx;
        if (candidateX >= 0) {
          nx = candidateX;
          nw = candidateW;
        } else {
          nx = 0;
          nw = r.origX + r.origW;
        }
      } else {
        nw = MIN_WIDTH;
        nx = r.origX + (r.origW - MIN_WIDTH);
      }
    }
    if (r.dir.includes('n')) {
      const candidateH = r.origH - dy;
      if (candidateH >= MIN_HEIGHT) {
        const candidateY = r.origY + dy;
        if (candidateY >= TOP_BAR_HEIGHT) {
          ny = candidateY;
          nh = candidateH;
        } else {
          ny = TOP_BAR_HEIGHT;
          nh = r.origY + r.origH - TOP_BAR_HEIGHT;
        }
      } else {
        nh = MIN_HEIGHT;
        ny = r.origY + (r.origH - MIN_HEIGHT);
      }
    }

    onResize(nx, ny, nw, nh);
  };

  const endResize = () => {
    resizeRef.current = null;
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

  const baseStyle = win.maximized
    ? maxStyle
    : { left: win.x, top: win.y, width: win.width, height: win.height, zIndex: win.zIndex };

  const isHidden = hidden || win.minimized;
  const style = isHidden ? { ...baseStyle, display: 'none' } : baseStyle;

  return (
    <div
      data-zuno-window="true"
      onMouseDown={onFocus}
      style={style}
      className={`fixed flex flex-col rounded-xl overflow-hidden backdrop-blur-xl transition-shadow ${
        focused
          ? 'bg-[#0b111e]/95 border border-[#367bf0]/55 shadow-2xl shadow-black/80'
          : 'bg-[#0b111e]/85 border border-slate-700/70 shadow-xl shadow-black/50'
      }`}
    >
      {/* Window Titlebar */}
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
          {win.splitZone && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
              {win.splitZone}
            </span>
          )}
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#367bf0]/15 text-[#6ea8fe]">WS {win.workspace}</span>
          <span className="text-[11px] font-mono text-slate-500">{meta.shortTitle}</span>
        </div>
      </div>

      {/* App Content (text selectable for clipboard copy) */}
      <div className="flex-1 min-h-0 overflow-hidden select-text">{children}</div>

      {/* Edge & Corner Resize Handles */}
      {!win.maximized && (
        <>
          <div
            onPointerDown={startResize('n')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute top-0 left-2 right-2 h-1.5 cursor-ns-resize z-20"
          />
          <div
            onPointerDown={startResize('s')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute bottom-0 left-2 right-2 h-1.5 cursor-ns-resize z-20"
          />
          <div
            onPointerDown={startResize('w')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute left-0 top-2 bottom-2 w-1.5 cursor-ew-resize z-20"
          />
          <div
            onPointerDown={startResize('e')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute right-0 top-2 bottom-2 w-1.5 cursor-ew-resize z-20"
          />
          <div
            onPointerDown={startResize('nw')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute top-0 left-0 w-3 h-3 cursor-nwse-resize z-30"
          />
          <div
            onPointerDown={startResize('ne')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute top-0 right-0 w-3 h-3 cursor-nesw-resize z-30"
          />
          <div
            onPointerDown={startResize('sw')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-30"
          />
          <div
            onPointerDown={startResize('se')}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            className="absolute bottom-0 right-0 w-3 h-3 cursor-nwse-resize z-30"
          />
        </>
      )}
    </div>
  );
}
