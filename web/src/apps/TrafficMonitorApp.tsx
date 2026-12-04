import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Download,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { TrafficAlert, TrafficEntry, TrafficSnapshot, VPSTrafficSummary } from '../types';

type TabId = 'live' | 'analytics' | 'alerts' | 'probe';

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function statusBadgeCls(code: number): string {
  if (code >= 500) return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
  if (code >= 400) return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
  if (code >= 300) return 'bg-sky-500/20 text-sky-300 border-sky-500/30';
  return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
}

function severityBadgeCls(sev: TrafficAlert['severity']): string {
  switch (sev) {
    case 'critical':
      return 'bg-rose-600/30 text-rose-200 border-rose-500/50';
    case 'high':
      return 'bg-orange-500/25 text-orange-200 border-orange-500/40';
    case 'medium':
      return 'bg-amber-500/20 text-amber-200 border-amber-500/40';
    default:
      return 'bg-sky-500/20 text-sky-200 border-sky-500/40';
  }
}

function TrendChart({
  values,
  stroke,
  fill,
}: {
  values: number[];
  stroke: string;
  fill: string;
}) {
  const w = 300;
  const h = 72;
  const pts = values.length > 1 ? values : [0, values[0] ?? 0];
  const maxVal = Math.max(1, ...pts);
  const step = w / Math.max(1, pts.length - 1);
  const coords = pts.map((v, i) => {
    const x = i * step;
    const y = h - (Math.max(0, v) / maxVal) * (h - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${coords.join(' L ')}`;
  const area = `${line} L ${w},${h} L 0,${h} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-20 overflow-visible">
      <path d={area} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function TrafficMonitorApp({ serverId }: { serverId: string | null }) {
  const [tab, setTab] = useState<TabId>('live');
  const [snap, setSnap] = useState<TrafficSnapshot | null>(null);
  const [vpsSummary, setVpsSummary] = useState<VPSTrafficSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');

  // Filters
  const [direction, setDirection] = useState('all');
  const [method, setMethod] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [intervalMs, setIntervalMs] = useState(2000);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Outgoing Probe
  const [probeMethod, setProbeMethod] = useState<'GET' | 'HEAD' | 'POST'>('GET');
  const [probeUrl, setProbeUrl] = useState('https://example.com');
  const [probePayload, setProbePayload] = useState('{"ping":"zuno"}');
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    url: string;
    statusCode: number;
    protocol: string;
    durationMs: number;
    bytes: number;
  } | null>(null);

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.trafficSnapshot({
        direction: direction === 'all' ? '' : direction,
        method: method === 'ALL' ? '' : method,
        status: statusFilter === 'all' ? '' : statusFilter,
        query,
        limit: 200,
      });
      setSnap(data);
      setErr('');
      if (serverId) {
        void api.getVPSTraffic(serverId).then(setVpsSummary).catch(() => {});
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, [direction, method, statusFilter, query, serverId]);

  useEffect(() => {
    if (intervalMs <= 0) return;
    const t = window.setInterval(() => {
      void load(true);
    }, intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs, direction, method, statusFilter, query, serverId]);

  const selectedEntry: TrafficEntry | null = useMemo(
    () => (snap?.entries ?? []).find((e) => e.id === selectedId) ?? null,
    [snap, selectedId]
  );

  const handleImportVPS = async () => {
    if (!serverId) return;
    try {
      const res = await api.importVPSTraffic(serverId);
      setVpsSummary(res.summary);
      setNotice(`Imported ${res.imported} VPS HTTP access log entries`);
      void load(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleAckAlert = async (id: string) => {
    try {
      await api.ackTrafficAlert(id);
      void load(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleClear = async (clearHistory: boolean) => {
    try {
      await api.clearTraffic(clearHistory);
      setSelectedId(null);
      setNotice(clearHistory ? 'Cleared traffic stream, alerts & history' : 'Cleared live traffic stream');
      void load(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleRunProbe = async () => {
    setProbing(true);
    setErr('');
    try {
      const res = await api.probeTraffic({
        method: probeMethod,
        url: probeUrl,
        payload: probeMethod === 'POST' ? probePayload : undefined,
      });
      setProbeResult(res);
      setNotice(`Outgoing ${probeMethod} ${res.url} → ${res.statusCode} (${res.durationMs} ms)`);
      void load(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setProbing(false);
    }
  };

  const exportReport = (format: 'json' | 'csv') => {
    if (!snap) return;
    let content = '';
    let mime = 'application/json';
    let ext = 'json';
    if (format === 'json') {
      content = JSON.stringify(snap, null, 2);
    } else {
      mime = 'text/csv';
      ext = 'csv';
      const header = 'Timestamp,Direction,Method,Status,Protocol,SourceIP,DestIP,DurationMs,BytesIn,BytesOut,Suspicious,URL\n';
      const rows = snap.entries.map((e) =>
        [
          e.timestamp,
          e.direction,
          e.method,
          e.statusCode,
          e.protocol,
          e.sourceIp,
          e.destIp,
          e.durationMs,
          e.bytesIn,
          e.bytesOut,
          e.suspicious,
          `"${e.url.replace(/"/g, '""')}"`,
        ].join(',')
      );
      content = header + rows.join('\n');
    }
    const blob = new Blob([content], { type: mime });
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = `zuno-http-traffic-report.${ext}`;
    a.click();
    URL.revokeObjectURL(u);
  };

  const an = snap?.analytics;
  const activeAlerts = an?.activeAlerts ?? 0;

  return (
    <div className="flex flex-col h-full bg-[#0b111e] text-slate-200 text-xs">
      {/* Top Navigation & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-[#070b14]">
        <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
          <button
            onClick={() => setTab('live')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'live' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="w-3.5 h-3.5" /> Live Stream ({snap?.entries.length ?? 0})
          </button>
          <button
            onClick={() => setTab('analytics')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'analytics' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" /> Analytics &amp; History
          </button>
          <button
            onClick={() => setTab('alerts')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'alerts' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" /> Alerts
            {activeAlerts > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                {activeAlerts}
              </span>
            )}
          </button>
          <button
            onClick={() => setTab('probe')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              tab === 'probe' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Send className="w-3.5 h-3.5" /> Outgoing Probe
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {serverId && (
            <button
              onClick={() => void handleImportVPS()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30"
              title="Import recent Nginx/Apache HTTP access logs from connected VPS"
            >
              <Server className="w-3 h-3" /> Sync VPS Logs
            </button>
          )}
          <select
            aria-label="Auto refresh interval"
            value={intervalMs}
            onChange={(e) => setIntervalMs(Number(e.target.value))}
            className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-slate-300 focus:outline-none"
          >
            <option value={2000}>Live: 2s</option>
            <option value={5000}>Live: 5s</option>
            <option value={0}>Paused</option>
          </select>
          <button
            onClick={() => void load(false)}
            className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Telemetry Strip */}
      {an && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-3 py-2 border-b border-slate-800/80 bg-slate-900/40">
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Requests Captured</div>
            <div className="font-mono text-sm font-semibold text-slate-100 mt-0.5">{an.totalRequests}</div>
            <div className="text-[10px] font-mono text-slate-400">
              {an.incomingCount} IN • {an.outgoingCount} OUT • {an.vpsCount} VPS
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">HTTP Bandwidth</div>
            <div className="font-mono text-sm font-semibold text-sky-300 mt-0.5">
              {formatBytes(an.totalBytesIn + an.totalBytesOut)}
            </div>
            <div className="text-[10px] font-mono text-slate-400">
              ↓ {formatBytes(an.totalBytesIn)} • ↑ {formatBytes(an.totalBytesOut)}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Response Time</div>
            <div className="font-mono text-sm font-semibold text-emerald-300 mt-0.5">
              {an.avgLatencyMs.toFixed(1)} ms <span className="text-[11px] text-slate-400 font-normal">avg</span>
            </div>
            <div className="text-[10px] font-mono text-slate-400">p95: {an.p95LatencyMs} ms</div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              {vpsSummary ? `VPS (${vpsSummary.interface || 'eth0'})` : 'Security Status'}
            </div>
            {vpsSummary ? (
              <>
                <div className="font-mono text-[11px] font-semibold text-indigo-300 mt-0.5">
                  RX {formatBytes(vpsSummary.rxBytes)} • TX {formatBytes(vpsSummary.txBytes)}
                </div>
                <div className="text-[10px] font-mono text-slate-400">
                  {vpsSummary.activeConns} active TCP sockets • {activeAlerts} alerts
                </div>
              </>
            ) : (
              <>
                <div className={`font-mono text-sm font-semibold mt-0.5 ${activeAlerts > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {activeAlerts > 0 ? `${activeAlerts} Active Alerts` : 'Nominal'}
                </div>
                <div className="text-[10px] font-mono text-slate-400">
                  4xx: {an.status4xx} • 5xx: {an.status5xx}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {err && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-rose-500/10 text-rose-300 border-b border-rose-500/20">
          <span>{err}</span>
          <button onClick={() => setErr('')}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {notice && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-emerald-500/10 text-emerald-300 border-b border-emerald-500/20">
          <span>{notice}</span>
          <button onClick={() => setNotice('')}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* TAB 1: LIVE STREAM */}
      {tab === 'live' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-slate-800 bg-slate-900/50">
            <select
              aria-label="Direction filter"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-200 focus:outline-none"
            >
              <option value="all">All Directions</option>
              <option value="incoming">Incoming</option>
              <option value="outgoing">Outgoing</option>
              <option value="vps">VPS Access Logs</option>
            </select>
            <select
              aria-label="HTTP Method filter"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-200 focus:outline-none"
            >
              <option value="ALL">All Methods</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="DELETE">DELETE</option>
            </select>
            <select
              aria-label="Status code filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-200 focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="2xx">2xx Success</option>
              <option value="3xx">3xx Redirect</option>
              <option value="4xx">4xx Client Error</option>
              <option value="5xx">5xx Server Error</option>
              <option value="suspicious">Suspicious Only</option>
            </select>
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by IP, URL, protocol, user-agent..."
                className="w-full bg-slate-950 border border-slate-800 rounded pl-8 pr-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-[#367bf0]"
              />
            </div>
            <button
              onClick={() => void handleClear(false)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
              title="Clear live entries"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-left font-mono border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-900 text-slate-400 border-b border-slate-800 text-[11px]">
                <tr>
                  <th className="px-2.5 py-2">Time</th>
                  <th className="px-2 py-2">Dir</th>
                  <th className="px-2 py-2">Method</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Proto</th>
                  <th className="px-2.5 py-2">Source → Destination</th>
                  <th className="px-2.5 py-2">URL / Endpoint</th>
                  <th className="px-2.5 py-2 text-right">Time</th>
                  <th className="px-2.5 py-2 text-right">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {(snap?.entries ?? []).map((e) => {
                  const isSel = e.id === selectedId;
                  const timeStr = e.timestamp.includes('T') ? e.timestamp.split('T')[1]?.replace('Z', '') : e.timestamp;
                  return (
                    <tr
                      key={e.id}
                      onClick={() => setSelectedId(isSel ? null : e.id)}
                      className={`cursor-pointer transition ${
                        isSel
                          ? 'bg-[#367bf0]/20'
                          : e.suspicious
                          ? 'bg-rose-500/10 hover:bg-rose-500/15'
                          : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-2.5 py-1.5 text-slate-400 whitespace-nowrap">{timeStr}</td>
                      <td className="px-2 py-1.5">
                        {e.direction === 'outgoing' ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                            <ArrowUpRight className="w-3 h-3" /> OUT
                          </span>
                        ) : e.direction === 'vps' ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px]">
                            VPS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px]">
                            <ArrowDownLeft className="w-3 h-3" /> IN
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-slate-100 font-semibold">{e.method}</td>
                      <td className="px-2 py-1.5">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${statusBadgeCls(e.statusCode)}`}>
                          {e.statusCode}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-slate-400 text-[11px]">{e.protocol}</td>
                      <td className="px-2.5 py-1.5 text-slate-300 truncate max-w-[190px]" title={`${e.sourceIp} → ${e.destIp}`}>
                        {e.sourceIp || '—'} <span className="text-slate-500">→</span> {e.destIp || '—'}
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-100 truncate max-w-[260px]" title={e.url}>
                        <div className="flex items-center gap-1.5">
                          {e.suspicious && (
                            <span title={e.alertReason} className="text-rose-400 shrink-0">
                              <AlertTriangle className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span className="truncate">{e.url}</span>
                        </div>
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-300 whitespace-nowrap">{e.durationMs} ms</td>
                      <td className="px-2.5 py-1.5 text-right text-slate-400 whitespace-nowrap">
                        {formatBytes(e.bytesIn + e.bytesOut)}
                      </td>
                    </tr>
                  );
                })}
                {(snap?.entries.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-slate-500 font-sans">
                      No matching HTTP traffic recorded yet. Interact with Zuno apps, click &ldquo;Sync VPS Logs&rdquo;, or send an Outgoing Probe.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Request / Response Detail Inspector */}
          {selectedEntry && (
            <div className="h-56 border-t border-slate-800 bg-slate-950 flex flex-col shrink-0">
              <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-slate-800">
                <div className="flex items-center gap-2 min-w-0 font-mono">
                  <span className="font-bold text-sky-300">{selectedEntry.method}</span>
                  <span className="text-slate-100 truncate">{selectedEntry.url}</span>
                  <span className="text-slate-400">
                    ({selectedEntry.sourceIp} → {selectedEntry.destIp} • {selectedEntry.protocol} • ↓{formatBytes(selectedEntry.bytesIn)} ↑{formatBytes(selectedEntry.bytesOut)})
                  </span>
                  {selectedEntry.alertReason && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px]">
                      {selectedEntry.alertReason}
                    </span>
                  )}
                </div>
                <button onClick={() => setSelectedId(null)} className="text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex-1 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800 overflow-hidden font-mono text-[11px]">
                <div className="p-2.5 overflow-y-auto space-y-1.5">
                  <div className="text-slate-400 font-sans font-semibold uppercase text-[10px]">Request Headers &amp; Body</div>
                  {selectedEntry.reqHeaders && Object.keys(selectedEntry.reqHeaders).length > 0 ? (
                    <div className="space-y-0.5">
                      {Object.entries(selectedEntry.reqHeaders).map(([k, v]) => (
                        <div key={k} className="break-all">
                          <span className="text-sky-400">{k}:</span> <span className="text-slate-300">{v}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-500">(no captured headers)</div>
                  )}
                  {selectedEntry.reqPreview && (
                    <pre className="p-2 rounded bg-slate-900 border border-slate-800 text-slate-200 whitespace-pre-wrap break-all">
                      {selectedEntry.reqPreview}
                    </pre>
                  )}
                </div>

                <div className="p-2.5 overflow-y-auto space-y-1.5">
                  <div className="text-slate-400 font-sans font-semibold uppercase text-[10px]">Response Headers &amp; Body</div>
                  {selectedEntry.respHeaders && Object.keys(selectedEntry.respHeaders).length > 0 ? (
                    <div className="space-y-0.5">
                      {Object.entries(selectedEntry.respHeaders).map(([k, v]) => (
                        <div key={k} className="break-all">
                          <span className="text-emerald-400">{k}:</span> <span className="text-slate-300">{v}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-500">(no captured headers)</div>
                  )}
                  {selectedEntry.respPreview && (
                    <pre className="p-2 rounded bg-slate-900 border border-slate-800 text-slate-200 whitespace-pre-wrap break-all">
                      {selectedEntry.respPreview}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ANALYTICS & HISTORICAL REPORTING */}
      {tab === 'analytics' && an && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-slate-300 font-medium">
              Historical Traffic Telemetry ({an.history.length} time buckets persisted)
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => exportReport('json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <Download className="w-3.5 h-3.5" /> Export JSON
              </button>
              <button
                onClick={() => exportReport('csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
              <button
                onClick={() => void handleClear(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" /> Reset History
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="flex items-center justify-between mb-1">
                <span className="font-medium text-slate-200">Request Volume / Min</span>
                <span className="font-mono text-sky-300">{an.history[an.history.length - 1]?.requests ?? 0} req</span>
              </div>
              <TrendChart
                values={an.history.map((b) => b.requests)}
                stroke="#38bdf8"
                fill="rgba(56,189,248,0.15)"
              />
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="flex items-center justify-between mb-1">
                <span className="font-medium text-slate-200">Bandwidth / Min</span>
                <span className="font-mono text-emerald-300">
                  {formatBytes((an.history[an.history.length - 1]?.bytesIn ?? 0) + (an.history[an.history.length - 1]?.bytesOut ?? 0))}
                </span>
              </div>
              <TrendChart
                values={an.history.map((b) => b.bytesIn + b.bytesOut)}
                stroke="#34d399"
                fill="rgba(52,211,153,0.15)"
              />
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="flex items-center justify-between mb-1">
                <span className="font-medium text-slate-200">Avg Latency / Min</span>
                <span className="font-mono text-amber-300">
                  {(an.history[an.history.length - 1]?.avgLatencyMs ?? 0).toFixed(1)} ms
                </span>
              </div>
              <TrendChart
                values={an.history.map((b) => b.avgLatencyMs)}
                stroke="#fbbf24"
                fill="rgba(251,191,36,0.15)"
              />
            </div>
          </div>

          {/* Status & Protocol Distribution */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
              <div className="font-medium text-slate-200">HTTP Status Distribution</div>
              <div className="grid grid-cols-4 gap-2 font-mono text-center">
                <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-emerald-300 font-bold text-sm">{an.status2xx}</div>
                  <div className="text-[10px] text-slate-400">2xx OK</div>
                </div>
                <div className="p-2 rounded bg-sky-500/10 border border-sky-500/20">
                  <div className="text-sky-300 font-bold text-sm">{an.status3xx}</div>
                  <div className="text-[10px] text-slate-400">3xx Redirect</div>
                </div>
                <div className="p-2 rounded bg-amber-500/10 border border-amber-500/20">
                  <div className="text-amber-300 font-bold text-sm">{an.status4xx}</div>
                  <div className="text-[10px] text-slate-400">4xx Client</div>
                </div>
                <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20">
                  <div className="text-rose-300 font-bold text-sm">{an.status5xx}</div>
                  <div className="text-[10px] text-slate-400">5xx Server</div>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
              <div className="font-medium text-slate-200">Protocols Observed</div>
              <div className="flex flex-wrap gap-2 font-mono">
                {Object.entries(an.protocols).map(([proto, count]) => (
                  <div key={proto} className="px-3 py-1.5 rounded bg-slate-950 border border-slate-800">
                    <span className="text-[#6ea8fe] font-semibold">{proto}</span>
                    <span className="text-slate-400 ml-2">{count}</span>
                  </div>
                ))}
                {Object.keys(an.protocols).length === 0 && <span className="text-slate-500">No protocol data yet</span>}
              </div>
            </div>
          </div>

          {/* Top Endpoints & Top IPs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 font-medium text-slate-200">Top Endpoints &amp; Targets</div>
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-slate-950/60 text-slate-400">
                  <tr>
                    <th className="px-3 py-1.5">Endpoint</th>
                    <th className="px-2 py-1.5 text-right">Reqs</th>
                    <th className="px-2 py-1.5 text-right">Avg</th>
                    <th className="px-3 py-1.5 text-right">Bytes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {(an.topEndpoints ?? []).map((ep) => (
                    <tr key={ep.target}>
                      <td className="px-3 py-1.5 text-slate-200 truncate max-w-[200px]" title={ep.target}>{ep.target}</td>
                      <td className="px-2 py-1.5 text-right text-sky-300">{ep.count}</td>
                      <td className="px-2 py-1.5 text-right text-slate-300">{ep.avgMs.toFixed(0)} ms</td>
                      <td className="px-3 py-1.5 text-right text-slate-400">{formatBytes(ep.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 font-medium text-slate-200">Top Source &amp; Destination IPs</div>
              <div className="grid grid-cols-2 divide-x divide-slate-800 font-mono text-[11px]">
                <div className="p-2.5 space-y-1">
                  <div className="text-[10px] uppercase text-slate-400 font-sans">Source IPs</div>
                  {(an.topSourceIps ?? []).map((ip) => (
                    <div key={ip.ip} className="flex items-center justify-between">
                      <span className="text-slate-200 truncate">{ip.ip}</span>
                      <span className="text-slate-400">{ip.requests} req</span>
                    </div>
                  ))}
                </div>
                <div className="p-2.5 space-y-1">
                  <div className="text-[10px] uppercase text-slate-400 font-sans">Destination IPs / Hosts</div>
                  {(an.topDestIps ?? []).map((ip) => (
                    <div key={ip.ip} className="flex items-center justify-between">
                      <span className="text-slate-200 truncate">{ip.ip}</span>
                      <span className="text-slate-400">{ip.requests} req</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SECURITY & PERFORMANCE ALERTS */}
      {tab === 'alerts' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/50">
            <span className="text-slate-300 font-medium">
              Suspicious Activity &amp; Anomaly Alerts ({snap?.alerts.length ?? 0})
            </span>
            {activeAlerts > 0 && (
              <button
                onClick={() => void handleAckAlert('all')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Acknowledge All
              </button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
            {(snap?.alerts ?? []).length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                No suspicious HTTP activity or latency anomalies detected.
              </div>
            ) : (
              (snap?.alerts ?? []).map((a) => (
                <div
                  key={a.id}
                  className={`flex items-start justify-between gap-3 px-3 py-2.5 ${
                    a.acknowledged ? 'opacity-60' : 'bg-rose-500/[0.04]'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] uppercase ${severityBadgeCls(a.severity)}`}>
                        {a.severity}
                      </span>
                      <span className="font-semibold text-slate-100">{a.category}</span>
                      <span className="font-mono text-[11px] text-slate-400">{a.timestamp}</span>
                    </div>
                    <div className="text-slate-300">{a.description}</div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {a.direction.toUpperCase()} • {a.sourceIp || '—'} → {a.destIp || '—'} • {a.method} {a.target}
                    </div>
                  </div>
                  {!a.acknowledged && (
                    <button
                      onClick={() => void handleAckAlert(a.id)}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
                    >
                      Acknowledge
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: OUTGOING HTTP PROBE */}
      {tab === 'probe' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3 max-w-2xl">
            <div className="font-semibold text-slate-100 text-sm">Outgoing HTTP Request Probe</div>
            <p className="text-slate-400">
              Dispatch an outgoing HTTP/HTTPS request from Zuno to verify external connectivity, response latency, protocol negotiation, and outgoing traffic capture.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Probe HTTP method"
                value={probeMethod}
                onChange={(e) => setProbeMethod(e.target.value as 'GET' | 'HEAD' | 'POST')}
                className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-200"
              >
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
                <option value="POST">POST</option>
              </select>
              <input
                value={probeUrl}
                onChange={(e) => setProbeUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleRunProbe()}
                placeholder="https://example.com"
                className="flex-1 bg-slate-950 border border-slate-800 rounded px-3 py-1.5 font-mono text-slate-100 focus:outline-none focus:border-[#367bf0]"
              />
              <button
                disabled={probing}
                onClick={() => void handleRunProbe()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#367bf0] hover:bg-[#367bf0]/90 text-white font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" /> {probing ? 'Sending...' : 'Send Request'}
              </button>
            </div>
            {probeMethod === 'POST' && (
              <textarea
                value={probePayload}
                onChange={(e) => setProbePayload(e.target.value)}
                rows={4}
                placeholder='{"key":"value"}'
                className="w-full bg-slate-950 border border-slate-800 rounded p-2.5 font-mono text-slate-200 focus:outline-none focus:border-[#367bf0]"
              />
            )}

            {probeResult && (
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-200 truncate">{probeResult.url}</span>
                <div className="flex items-center gap-3">
                  <span className={`px-1.5 py-0.5 rounded border ${statusBadgeCls(probeResult.statusCode)}`}>
                    HTTP {probeResult.statusCode}
                  </span>
                  <span className="text-sky-300">{probeResult.protocol}</span>
                  <span className="text-emerald-300">{probeResult.durationMs} ms</span>
                  <span className="text-slate-400">{formatBytes(probeResult.bytes)}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
