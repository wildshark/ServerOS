import { useRef } from 'react';
import type { OSWindow, SplitZone } from '../types';
import type { TaskbarConfig } from './WallpaperModal';

const MIN_SPLIT_W = 320;
const MIN_SPLIT_H = 220;

export function getWorkspaceBounds(taskbar: TaskbarConfig) {
  const pinned = !taskbar.autoHide;
  const left = pinned && taskbar.position === 'left' ? 72 : 8;
  const right = pinned && taskbar.position === 'right' ? 72 : 8;
  const bottom = pinned && taskbar.position === 'bottom' ? 72 : 12;
  const top = 44;
  const width = Math.max(640, window.innerWidth - left - right);
  const height = Math.max(440, window.innerHeight - top - bottom);
  return { left, top, width, height };
}

export function detectSnapZone(clientX: number, clientY: number): SplitZone | null {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const nearLeft = clientX <= 20;
  const nearRight = clientX >= w - 20;
  const nearTop = clientY <= 72;
  const nearBottom = clientY >= h - 36;

  if (nearLeft && nearTop) return 'top-left';
  if (nearRight && nearTop) return 'top-right';
  if (nearLeft && nearBottom) return 'bottom-left';
  if (nearRight && nearBottom) return 'bottom-right';
  if (nearLeft) return 'left';
  if (nearRight) return 'right';
  return null;
}

export function getSnapRect(zone: SplitZone, taskbar: TaskbarConfig) {
  const b = getWorkspaceBounds(taskbar);
  const halfW = Math.floor(b.width / 2);
  const halfH = Math.floor(b.height / 2);

  switch (zone) {
    case 'left':
      return { x: b.left, y: b.top, width: halfW, height: b.height };
    case 'right':
      return { x: b.left + halfW, y: b.top, width: b.width - halfW, height: b.height };
    case 'top-left':
      return { x: b.left, y: b.top, width: halfW, height: halfH };
    case 'top-right':
      return { x: b.left + halfW, y: b.top, width: b.width - halfW, height: halfH };
    case 'bottom-left':
      return { x: b.left, y: b.top + halfH, width: halfW, height: b.height - halfH };
    case 'bottom-right':
      return { x: b.left + halfW, y: b.top + halfH, width: b.width - halfW, height: b.height - halfH };
  }
}

interface DividerProps {
  windows: OSWindow[];
  workspace: number;
  onUpdateWindows: (updater: (prev: OSWindow[]) => OSWindow[]) => void;
}

export function SplitDividers({ windows, workspace, onUpdateWindows }: DividerProps) {
  const dragRef = useRef<{
    axis: 'x' | 'y';
    side?: 'left' | 'right' | 'all';
    startPos: number;
    leftIds: string[];
    rightIds: string[];
    topIds: string[];
    bottomIds: string[];
    orig: Record<string, { x: number; y: number; width: number; height: number }>;
  } | null>(null);

  const visible = windows.filter((w) => w.workspace === workspace && !w.minimized && !w.maximized);
  const leftSide = visible.filter((w) => w.splitZone === 'left' || w.splitZone === 'top-left' || w.splitZone === 'bottom-left');
  const rightSide = visible.filter((w) => w.splitZone === 'right' || w.splitZone === 'top-right' || w.splitZone === 'bottom-right');

  // Horizontal divider between leftSide and rightSide windows
  const hasHorizontalSplit = leftSide.length > 0 && rightSide.length > 0;
  const hSplitX = hasHorizontalSplit ? leftSide[0].x + leftSide[0].width : 0;
  const hSplitTop = hasHorizontalSplit ? Math.min(...leftSide.map((w) => w.y), ...rightSide.map((w) => w.y)) : 0;
  const hSplitBottom = hasHorizontalSplit
    ? Math.max(...leftSide.map((w) => w.y + w.height), ...rightSide.map((w) => w.y + w.height))
    : 0;

  // Vertical dividers between top-left & bottom-left, or top-right & bottom-right
  const topLeft = visible.filter((w) => w.splitZone === 'top-left');
  const bottomLeft = visible.filter((w) => w.splitZone === 'bottom-left');
  const topRight = visible.filter((w) => w.splitZone === 'top-right');
  const bottomRight = visible.filter((w) => w.splitZone === 'bottom-right');

  const snapshotOrig = (items: OSWindow[]) => {
    const map: Record<string, { x: number; y: number; width: number; height: number }> = {};
    for (const w of items) {
      map[w.id] = { x: w.x, y: w.y, width: w.width, height: w.height };
    }
    return map;
  };

  const startHorizontalDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const all = [...leftSide, ...rightSide];
    dragRef.current = {
      axis: 'x',
      startPos: e.clientX,
      leftIds: leftSide.map((w) => w.id),
      rightIds: rightSide.map((w) => w.id),
      topIds: [],
      bottomIds: [],
      orig: snapshotOrig(all),
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const startVerticalDrag = (topWins: OSWindow[], bottomWins: OSWindow[]) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const all = [...topWins, ...bottomWins];
    dragRef.current = {
      axis: 'y',
      startPos: e.clientY,
      leftIds: [],
      rightIds: [],
      topIds: topWins.map((w) => w.id),
      bottomIds: bottomWins.map((w) => w.id),
      orig: snapshotOrig(all),
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;

    if (d.axis === 'x') {
      const rawDx = e.clientX - d.startPos;
      const maxLeftShrink = Math.min(...d.leftIds.map((id) => d.orig[id].width - MIN_SPLIT_W));
      const maxRightShrink = Math.min(...d.rightIds.map((id) => d.orig[id].width - MIN_SPLIT_W));
      const dx = Math.max(-maxLeftShrink, Math.min(maxRightShrink, rawDx));

      onUpdateWindows((prev) =>
        prev.map((w) => {
          if (d.leftIds.includes(w.id)) {
            const o = d.orig[w.id];
            return { ...w, width: o.width + dx };
          }
          if (d.rightIds.includes(w.id)) {
            const o = d.orig[w.id];
            return { ...w, x: o.x + dx, width: o.width - dx };
          }
          return w;
        })
      );
    } else {
      const rawDy = e.clientY - d.startPos;
      const maxTopShrink = Math.min(...d.topIds.map((id) => d.orig[id].height - MIN_SPLIT_H));
      const maxBottomShrink = Math.min(...d.bottomIds.map((id) => d.orig[id].height - MIN_SPLIT_H));
      const dy = Math.max(-maxTopShrink, Math.min(maxBottomShrink, rawDy));

      onUpdateWindows((prev) =>
        prev.map((w) => {
          if (d.topIds.includes(w.id)) {
            const o = d.orig[w.id];
            return { ...w, height: o.height + dy };
          }
          if (d.bottomIds.includes(w.id)) {
            const o = d.orig[w.id];
            return { ...w, y: o.y + dy, height: o.height - dy };
          }
          return w;
        })
      );
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  return (
    <>
      {hasHorizontalSplit && (
        <div
          onPointerDown={startHorizontalDrag}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          title="Drag left or right to resize split windows"
          style={{ left: hSplitX - 4, top: hSplitTop, height: Math.max(40, hSplitBottom - hSplitTop) }}
          className="fixed w-2 z-[5500] cursor-ew-resize group flex items-center justify-center"
        >
          <div className="w-0.5 h-12 rounded-full bg-[#367bf0]/40 group-hover:bg-[#367bf0] transition-colors" />
        </div>
      )}

      {topLeft.length > 0 && bottomLeft.length > 0 && (
        <div
          onPointerDown={startVerticalDrag(topLeft, bottomLeft)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          title="Drag up or down to resize corner split windows"
          style={{
            left: topLeft[0].x,
            top: topLeft[0].y + topLeft[0].height - 4,
            width: topLeft[0].width,
          }}
          className="fixed h-2 z-[5500] cursor-ns-resize group flex items-center justify-center"
        >
          <div className="h-0.5 w-12 rounded-full bg-[#367bf0]/40 group-hover:bg-[#367bf0] transition-colors" />
        </div>
      )}

      {topRight.length > 0 && bottomRight.length > 0 && (
        <div
          onPointerDown={startVerticalDrag(topRight, bottomRight)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          title="Drag up or down to resize corner split windows"
          style={{
            left: topRight[0].x,
            top: topRight[0].y + topRight[0].height - 4,
            width: topRight[0].width,
          }}
          className="fixed h-2 z-[5500] cursor-ns-resize group flex items-center justify-center"
        >
          <div className="h-0.5 w-12 rounded-full bg-[#367bf0]/40 group-hover:bg-[#367bf0] transition-colors" />
        </div>
      )}
    </>
  );
}
