import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Container,
  Monitor,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { SandboxCLIInfo, SandboxJob, SandboxStatus } from '../types';

export function DockerSandboxApp({ serverId }: { serverId: string | null }) {
  const [target, setTarget] = useState<'vps' | 'windows'>(serverId ? 'vps' : 'windows');
  const [status, setStatus] = useState<SandboxStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [sandboxPromptOpen, setSandboxPromptOpen] = useState(false);
  const [cliPrompt, setCliPrompt] = useState<SandboxCLIInfo | null>(null);

  const [activeJob, setActiveJob] = useState<SandboxJob | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<{ action: string; cli?: string } | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const checkStatus = async (promptIfMissing = false) => {
    if (target === 'vps' && !serverId) {
      setStatus(null);
      setErr('Connect to an SSH VPS server or switch target to Windows Docker (Local).');
      return;
    }
    setChecking(true);
    setErr('');
    try {
      const st = await api.sandboxStatus(target, serverId);
      setStatus(st);
      if (promptIfMissing && (!st.dockerInstalled || !st.dockerRunning || !st.sandboxExists)) {
        setSandboxPromptOpen(true);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkStatus(true);
  }, [target, serverId]);

  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') return;
    const t = window.setInterval(() => {
      void api.getSandboxJob(activeJob.id).then((updated) => {
        setActiveJob(updated);
        if (updated.status === 'success') {
          setLastFailedAction(null);
          setNotice({ type: 'success', text: `${updated.step}: completed successfully.` });
          void checkStatus(false);
        } else if (updated.status === 'failed') {
          setLastFailedAction({ action: updated.action, cli: updated.cli });
          setNotice({ type: 'error', text: updated.error || 'Sandbox operation failed.' });
        }
      }).catch(() => {});
    }, 350);
    return () => window.clearInterval(t);
  }, [activeJob?.id, activeJob?.status]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeJob?.logs.length]);

  const runJob = async (action: string, cli?: string) => {
    setErr('');
    setNotice(null);
    setLastFailedAction(null);
    try {
      const job = await api.startSandboxJob({ target, serverId, action, cli });
      setActiveJob(job);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0b111e] text-slate-200 text-xs relative">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-[#070b14]">
        <div className="flex items-center gap-2">
          <Container className="w-4 h-4 text-cyan-400" />
          <span className="font-semibold text-slate-100">Docker Sandbox</span>
          <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px]">
            AI CLI Isolation
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            <button
              onClick={() => setTarget('vps')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition ${
                target === 'vps' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Server className="w-3 h-3" /> VPS (SSH)
            </button>
            <button
              onClick={() => setTarget('windows')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition ${
                target === 'windows' ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Monitor className="w-3 h-3" /> Windows Docker
            </button>
          </div>
          <button
            onClick={() => void checkStatus(false)}
            className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Re-check Docker & Sandbox"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Notifications */}
      {err && (
        <div className="px-3 py-1.5 bg-rose-500/10 text-rose-300 border-b border-rose-500/20 flex items-center justify-between">
          <span>{err}</span>
        </div>
      )}
      {notice && (
        <div
          className={`px-3 py-1.5 border-b flex items-center justify-between ${
            notice.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
              : 'bg-rose-500/10 text-rose-300 border-rose-500/20'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {notice.type === 'success' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
            {notice.text}
          </span>
          {notice.type === 'error' && lastFailedAction && (
            <button
              onClick={() => void runJob(lastFailedAction.action, lastFailedAction.cli)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/25 hover:bg-rose-500/35 text-rose-200 font-medium"
            >
              <RotateCw className="w-3 h-3" /> Retry
            </button>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Docker & Sandbox Environment Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Docker Engine ({target.toUpperCase()})</div>
            <div className="flex items-center gap-2 mt-1">
              <span className={`w-2 h-2 rounded-full ${status?.dockerRunning ? 'bg-emerald-400' : 'bg-rose-400'}`} />
              <span className="font-medium text-slate-100">
                {status?.dockerRunning
                  ? `Running (${status.dockerVersion || 'ready'})`
                  : status?.dockerInstalled
                  ? 'Installed (Stopped)'
                  : 'Not Installed'}
              </span>
            </div>
            {target === 'windows' && status && (
              <div className="text-[11px] text-slate-400 mt-1">
                Docker Desktop: {status.desktopDetected ? 'Detected' : 'Not detected'}
              </div>
            )}
          </div>

          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Docker Sandbox Environment</div>
            <div className="flex items-center justify-between mt-1">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${status?.sandboxExists ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                <span className="font-medium text-slate-100">
                  {status?.sandboxExists ? 'Configured & Ready' : 'Not Installed'}
                </span>
              </div>
              {!status?.sandboxExists && status && (
                <button
                  onClick={() => setSandboxPromptOpen(true)}
                  className="px-2 py-0.5 rounded bg-[#367bf0] hover:bg-[#367bf0]/90 text-white text-[11px]"
                >
                  Setup
                </button>
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono mt-1">
              net: {status?.networkReady ? 'ok' : 'missing'} • vol: {status?.volumeReady ? 'ok' : 'missing'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Containerized AI CLIs</div>
            <div className="font-mono text-sm font-semibold text-cyan-300 mt-1">
              {(status?.clis || []).filter((c) => c.installed && c.running).length} / 3 Active
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Claude • OpenCode • Gemini</div>
          </div>
        </div>

        {/* Supported AI CLIs */}
        <div className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            AI CLI Sandbox Containers
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {(status?.clis || []).map((cli) => (
              <div
                key={cli.id}
                className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Box className="w-4 h-4 text-cyan-400" />
                      <span className="font-semibold text-slate-100">{cli.name}</span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        cli.installed && cli.running
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {cli.installed && cli.running ? 'Operational' : 'Not Installed'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 mt-1.5 truncate">{cli.package}</div>
                  <div className="font-mono text-[10px] text-slate-500 mt-0.5">Container: {cli.containerName}</div>
                </div>

                <div className="flex items-center gap-1.5">
                  {cli.installed && cli.running ? (
                    <>
                      <button
                        disabled={activeJob?.status === 'running'}
                        onClick={() => void runJob('validate_cli', cli.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" /> Validate
                      </button>
                      <button
                        disabled={activeJob?.status === 'running'}
                        onClick={() => void runJob('remove_cli', cli.id)}
                        className="p-1.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 disabled:opacity-50"
                        title="Remove container"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      disabled={activeJob?.status === 'running' || (target === 'vps' && !serverId)}
                      onClick={() => setCliPrompt(cli)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded bg-[#367bf0] hover:bg-[#367bf0]/90 text-white font-medium disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" /> Install in Sandbox
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Real-Time Installation & Validation Console */}
        <div className="rounded-xl border border-slate-800 bg-slate-950 overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/70">
            <div className="flex items-center gap-2">
              <Terminal className="w-3.5 h-3.5 text-cyan-400" />
              <span className="font-medium text-slate-200">
                Sandbox Deployment Log {activeJob ? `• ${activeJob.step} (${activeJob.progress}%)` : ''}
              </span>
            </div>
            {activeJob && (
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                  activeJob.status === 'running'
                    ? 'bg-amber-500/20 text-amber-300'
                    : activeJob.status === 'success'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {activeJob.status.toUpperCase()}
              </span>
            )}
          </div>
          {activeJob && (
            <div className="h-1 bg-slate-900">
              <div
                className={`h-full transition-all duration-300 ${
                  activeJob.status === 'failed' ? 'bg-rose-500' : 'bg-cyan-400'
                }`}
                style={{ width: `${activeJob.progress}%` }}
              />
            </div>
          )}
          <div className="p-3 h-40 overflow-y-auto font-mono text-[11px] space-y-1 text-slate-300">
            {activeJob?.logs.length ? (
              activeJob.logs.map((line, i) => (
                <div key={i} className={line.includes('ERROR:') ? 'text-rose-300' : 'text-slate-300'}>
                  {line}
                </div>
              ))
            ) : (
              <div className="text-slate-500">Ready. Select an action above to view live installation and validation logs.</div>
            )}
            <div ref={logEndRef} />
          </div>
        </div>
      </div>

      {/* Confirmation Dialog: Docker Sandbox Not Found */}
      {sandboxPromptOpen && (
        <div className="absolute inset-0 z-30 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b111e] border border-[#367bf0]/50 shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-800 bg-[#070b14]">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <span className="font-semibold text-slate-100 text-sm">Docker Sandbox Not Found</span>
            </div>
            <div className="p-4 text-xs text-slate-300 leading-relaxed">
              Docker Sandbox is not currently installed on this VPS. Would you like to install and configure it now?
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800 bg-slate-900/60">
              <button
                onClick={() => setSandboxPromptOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                No
              </button>
              <button
                onClick={() => {
                  setSandboxPromptOpen(false);
                  void runJob('setup_sandbox');
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#367bf0] hover:bg-[#367bf0]/90 text-white font-semibold"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog: AI CLI Container Install */}
      {cliPrompt && (
        <div className="absolute inset-0 z-30 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b111e] border border-[#367bf0]/50 shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-800 bg-[#070b14]">
              <Container className="w-4 h-4 text-cyan-400" />
              <span className="font-semibold text-slate-100 text-sm">Install {cliPrompt.name}</span>
            </div>
            <div className="p-4 text-xs text-slate-300 leading-relaxed">
              {cliPrompt.name} sandbox container (<span className="font-mono text-cyan-300">{cliPrompt.containerName}</span>) was not found. Would you like to pull the image, create the container, and install <span className="font-mono text-emerald-300">{cliPrompt.package}</span> now?
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800 bg-slate-900/60">
              <button
                onClick={() => setCliPrompt(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                No
              </button>
              <button
                onClick={() => {
                  const targetCli = cliPrompt.id;
                  setCliPrompt(null);
                  void runJob('install_cli', targetCli);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#367bf0] hover:bg-[#367bf0]/90 text-white font-semibold"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
