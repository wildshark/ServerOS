import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, Cpu, Database, Gauge, HardDrive, Wifi } from 'lucide-react';
import { api } from '../../api';
import type { DBMonitorSnapshot } from '../../types';
import { Empty, Spinner, formatBytes, useDB } from './shared';

export function MonitorPanel() {
  const { profile, db } = useDB();
  const [snap, setSnap] = useState<DBMonitorSnapshot | null>(null);
  const [wsLive, setWsLive] = useState(false);

  useEffect(() => {
    let closed = false;
    setSnap(null);
    void api.dbMonitor(profile.id, db).then((s) => !closed && setSnap(s)).catch(() => undefined);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/db/monitor/ws?profileId=${encodeURIComponent(profile.id)}&db=${encodeURIComponent(db)}`);
    ws.onopen = () => !closed && setWsLive(true);
    ws.onclose = () => !closed && setWsLive(false);
    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as DBMonitorSnapshot;
        if (!closed) setSnap(parsed);
      } catch {
        // ignore malformed frame
      }
    };
    return () => {
      closed = true;
      ws.close();
    };
  }, [profile.id, db]);

  if (!snap) return <Spinner label="Connecting to real-time WebSocket database monitor…" />;

  const kpis = [
    { label: 'Active Connections', value: `${snap.activeConnections} / ${snap.maxConnections}`, icon: Wifi, tone: 'text-sky-400' },
    { label: 'Queries / Sec', value: `${snap.queriesPerSec.toFixed(1)} QPS`, icon: Gauge, tone: 'text-emerald-400' },
    { label: 'Cache Hit Ratio', value: `${snap.cacheHitRatio.toFixed(1)}%`, icon: Activity, tone: 'text-violet-400' },
    { label: 'CPU / Memory', value: `${snap.cpuPercent.toFixed(1)}% · ${snap.memoryMb} MB`, icon: Cpu, tone: 'text-amber-400' },
    { label: 'Database Size', value: formatBytes(snap.databaseSizeBytes), icon: HardDrive, tone: 'text-cyan-400' },
  ];

  const tableEntries = Object.entries(snap.tableSizes || {}).sort((a, b) => b[1] - a[1]);

  return (
    <div className="flex flex-col h-full min-h-0 overflow-auto p-3 space-y-4 bg-[var(--db-bg)]">
      <div className="flex items-center gap-2 text-[11px]">
        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full ${wsLive ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${wsLive ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
          {wsLive ? 'WebSocket Live Stream (2s)' : 'Snapshot Mode'}
        </span>
        <span className="text-[var(--db-muted)] ml-auto font-mono">Updated {new Date(snap.timestamp).toLocaleTimeString()}</span>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)]">
              <div className="flex items-center justify-between text-[11px] text-[var(--db-muted)]">
                <span>{k.label}</span>
                <Icon className={`w-4 h-4 ${k.tone}`} />
              </div>
              <div className="mt-1 text-[15px] font-semibold font-mono">{k.value}</div>
            </div>
          );
        })}
      </div>

      {/* Table Sizes */}
      <section className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)] space-y-2">
        <div className="flex items-center gap-2 text-[12px] font-semibold">
          <Database className="w-4 h-4 text-[var(--db-accent)]" /> Table Storage Footprint
        </div>
        {!tableEntries.length ? (
          <Empty>No table size telemetry available.</Empty>
        ) : (
          <div className="space-y-1.5">
            {tableEntries.map(([name, bytes]) => {
              const pct = Math.min(100, Math.max(4, Math.round((bytes / Math.max(1, snap.databaseSizeBytes)) * 100)));
              return (
                <div key={name} className="flex items-center gap-3 text-[11px] font-mono">
                  <span className="w-40 truncate">{name}</span>
                  <div className="flex-1 h-2 rounded bg-[var(--db-panel2)] overflow-hidden">
                    <div className="h-full bg-[var(--db-accent)]" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-20 text-right text-[var(--db-muted)]">{formatBytes(bytes)}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Running Queries */}
      <section className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)] space-y-2">
        <h3 className="text-[12px] font-semibold">Running Queries ({snap.runningQueries?.length || 0})</h3>
        <table className="w-full text-[11px] font-mono border-collapse">
          <thead className="text-left text-[var(--db-muted)] border-b border-[var(--db-border)]">
            <tr>
              <th className="py-1">PID</th>
              <th className="py-1">User</th>
              <th className="py-1">State</th>
              <th className="py-1">Duration</th>
              <th className="py-1">SQL</th>
            </tr>
          </thead>
          <tbody>
            {(snap.runningQueries || []).map((q) => (
              <tr key={q.pid} className="border-b border-[var(--db-border)]">
                <td className="py-1">{q.pid}</td>
                <td>{q.user}</td>
                <td>{q.state}</td>
                <td>{q.durationMs} ms</td>
                <td className="truncate max-w-md">{q.sql}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Slow Queries */}
      <section className="p-3 rounded border border-amber-500/30 bg-amber-500/5 space-y-2">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-amber-500">
          <AlertTriangle className="w-4 h-4" /> Slow Queries (&gt; 1000 ms)
        </div>
        {!snap.slowQueries?.length ? (
          <Empty>No slow queries recorded.</Empty>
        ) : (
          snap.slowQueries.map((q) => (
            <div key={q.pid} className="p-2 rounded border border-[var(--db-border)] bg-[var(--db-panel)] text-[11px] font-mono">
              <div className="flex justify-between text-amber-500 mb-1">
                <span>
                  PID {q.pid} · {q.user}
                </span>
                <span>{q.durationMs} ms</span>
              </div>
              <div>{q.sql}</div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
