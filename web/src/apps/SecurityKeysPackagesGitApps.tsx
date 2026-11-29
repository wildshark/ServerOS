import { useEffect, useState } from 'react';
import { GitBranch, KeyRound, Package, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { GitStatus, PackageInfo, SecuritySummary } from '../types';

export function SecurityApp({ serverId }: { serverId: string }) {
  const [data, setData] = useState<SecuritySummary | null>(null);

  const load = async () => {
    setData(await api.getSecurity(serverId));
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  if (!data) return <div className="p-4 text-xs text-slate-400">Loading security telemetry...</div>;

  return (
    <div className="flex flex-col h-full text-xs overflow-y-auto p-3 space-y-3">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium text-amber-300">
          <ShieldAlert className="w-4 h-4" /> Firewall, Fail2ban & Login Audit
        </span>
        <button onClick={() => void load()} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>
      {[
        { title: 'UFW Firewall', lines: data.ufw },
        { title: 'Fail2ban', lines: data.fail2ban },
        { title: 'Recent Logins (last)', lines: data.logins },
        { title: 'Failed SSH Attempts (lastb)', lines: data.failed },
      ].map((sec) => (
        <div key={sec.title} className="rounded-lg bg-slate-900/70 border border-slate-800 p-3">
          <div className="font-semibold text-slate-200 mb-1.5">{sec.title}</div>
          <pre className="font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
            {(sec.lines && sec.lines.length > 0) ? sec.lines.join('\n') : 'No entries'}
          </pre>
        </div>
      ))}
    </div>
  );
}

export function SSHKeysApp({ serverId }: { serverId: string }) {
  const [keys, setKeys] = useState<string[]>([]);
  const [newKey, setNewKey] = useState('');
  const [msg, setMsg] = useState('');

  const load = async () => {
    setKeys(await api.listSSHKeys(serverId));
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const add = async () => {
    try {
      await api.addSSHKey(serverId, newKey);
      setNewKey('');
      setMsg('Key added to ~/.ssh/authorized_keys');
      void load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const remove = async (idx: number) => {
    await api.removeSSHKey(serverId, idx);
    void load();
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 p-2.5 border-b border-slate-800 bg-slate-900/60">
        <input
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
          placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... user@host"
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button onClick={() => void add()} className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400 flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Authorize Key
        </button>
      </div>
      {msg && <div className="px-3 py-1 bg-amber-500/10 text-amber-300 border-b border-amber-500/20">{msg}</div>}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 p-2">
        {keys.map((k, i) => (
          <div key={i} className="flex items-center justify-between gap-3 px-2.5 py-2 hover:bg-slate-800/40 rounded">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-amber-400 shrink-0" />
              <code className="font-mono text-slate-200 truncate">{k}</code>
            </div>
            <button onClick={() => void remove(i)} className="p-1 text-slate-500 hover:text-rose-400 shrink-0">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PackagesApp({ serverId }: { serverId: string }) {
  const [pkgs, setPkgs] = useState<PackageInfo[]>([]);
  const [filter, setFilter] = useState('');

  const load = async () => {
    setPkgs(await api.listPackages(serverId));
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const filtered = pkgs.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 p-2.5 border-b border-slate-800 bg-slate-900/60">
        <input
          placeholder="Search installed packages..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button onClick={() => void load()} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50">
        {filtered.map((p, i) => (
          <div key={i} className="flex items-center justify-between px-3 py-2 hover:bg-slate-800/40">
            <div className="flex items-center gap-2">
              <Package className="w-3.5 h-3.5 text-sky-400" />
              <span className="font-mono font-medium text-slate-100">{p.name}</span>
            </div>
            <span className="font-mono text-slate-400">{p.version}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GitApp({ serverId }: { serverId: string }) {
  const [repoPath, setRepoPath] = useState('/srv/app');
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [out, setOut] = useState('');

  const load = async () => {
    try {
      setStatus(await api.getGit(serverId, repoPath));
      setOut('');
    } catch (e) {
      setOut((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, [serverId]);

  const run = async (action: string) => {
    const res = await api.runGit(serverId, repoPath, action);
    setOut(res.stdout || res.stderr);
    void load();
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 p-2.5 border-b border-slate-800 bg-slate-900/60">
        <input
          value={repoPath}
          onChange={(e) => setRepoPath(e.target.value)}
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button onClick={() => void load()} className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">Inspect</button>
        <button onClick={() => void run('fetch')} className="px-2.5 py-1.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30">Fetch</button>
        <button onClick={() => void run('pull')} className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400">Pull</button>
      </div>
      {status && (
        <div className="p-3 space-y-3 overflow-y-auto">
          <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 space-y-1.5 font-mono">
            <div className="flex items-center gap-2 text-amber-300 font-semibold">
              <GitBranch className="w-4 h-4" /> Branch: {status.branch || 'unknown'}
            </div>
            <div className="text-slate-300">HEAD: {status.commit || '—'}</div>
            <div className="text-slate-400">Remote: {status.remote || '—'}</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800">
            <div className="font-semibold text-slate-200 mb-1.5">Working Tree Changes</div>
            <pre className="font-mono text-[11px] text-slate-300">
              {status.changes && status.changes.length > 0 ? status.changes.join('\n') : 'Working tree clean'}
            </pre>
          </div>
          {out && <pre className="p-2.5 rounded bg-slate-950 border border-slate-800 font-mono text-emerald-300">{out}</pre>}
        </div>
      )}
    </div>
  );
}
