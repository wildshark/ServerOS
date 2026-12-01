import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { readClipboardText, writeClipboardText } from '../components/ClipboardMenu';

export function TerminalApp({ serverId }: { serverId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed'>('connecting');

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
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
    fit.fit();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/servers/${encodeURIComponent(serverId)}/terminal`);
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
      setStatus('connected');
      fit.fit();
      ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(ev.data));
      } else if (typeof ev.data === 'string') {
        term.write(ev.data);
      }
    };

    ws.onclose = () => {
      setStatus('closed');
      term.write('\r\n\x1b[33m[Session closed]\x1b[0m\r\n');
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
      }
    });

    const ro = new ResizeObserver(() => {
      fit.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      disp.dispose();
      ws.close();
      term.dispose();
    };
  }, [serverId]);

  return (
    <div className="flex flex-col h-full bg-[#070b14]">
      <div className="flex items-center justify-between px-3 py-1.5 text-xs border-b border-slate-800/80 bg-[#0b111e]">
        <span className="text-[#6ea8fe] font-mono">kali-ssh://xterm-256color</span>
        <span className={status === 'connected' ? 'text-emerald-400' : status === 'connecting' ? 'text-amber-400' : 'text-rose-400'}>
          ● {status}
        </span>
      </div>
      <div ref={hostRef} className="flex-1 p-2 overflow-hidden" />
    </div>
  );
}
