import { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { api } from '../api';
import type { AuthType, ServerProfile } from '../types';

interface Props {
  initialProfile?: ServerProfile;
  onClose: () => void;
  onConnected: (profile: ServerProfile) => void;
  onSaved?: (profile: ServerProfile) => void;
}

export function ServerModal({ initialProfile, onClose, onConnected, onSaved }: Props) {
  const isEdit = Boolean(initialProfile);
  const [name, setName] = useState(initialProfile?.name ?? '');
  const [host, setHost] = useState(initialProfile?.host ?? '');
  const [port, setPort] = useState(String(initialProfile?.port ?? 22));
  const [username, setUsername] = useState(initialProfile?.username ?? 'root');
  const [authType, setAuthType] = useState<AuthType>(initialProfile?.authType ?? 'key');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pendingHostKey, setPendingHostKey] = useState<{ id: string; fingerprint: string; keyType: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const buildPayload = () => ({
    name: name.trim(),
    host: host.trim(),
    port: parseInt(port, 10) || 22,
    username: username.trim(),
    authType,
    privateKey: authType === 'key' && privateKey ? privateKey : undefined,
    passphrase: authType === 'key' && passphrase ? passphrase : undefined,
    password: authType === 'password' && password ? password : undefined,
  });

  const saveOnly = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = buildPayload();
      const saved = initialProfile
        ? await api.updateServer(initialProfile.id, payload)
        : await api.saveServer(payload);
      if (onSaved) {
        onSaved(saved);
      } else {
        onClose();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = buildPayload();
      const saved = initialProfile
        ? await api.updateServer(initialProfile.id, payload)
        : await api.saveServer(payload);
      try {
        const connected = await api.connectServer(saved.id);
        onConnected(connected);
      } catch (connErr) {
        const ce = connErr as Error & { fingerprint?: string; keyType?: string };
        if (ce.fingerprint) {
          setPendingHostKey({ id: saved.id, fingerprint: ce.fingerprint, keyType: ce.keyType || 'ssh' });
        } else {
          setError(ce.message);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const trustAndConnect = async () => {
    if (!pendingHostKey) return;
    setBusy(true);
    try {
      await api.saveServer({
        id: pendingHostKey.id,
        name: name.trim(),
        host: host.trim(),
        port: parseInt(port, 10) || 22,
        username: username.trim(),
        authType,
        trustedFingerprint: pendingHostKey.fingerprint,
      });
      const connected = await api.connectServer(pendingHostKey.id);
      onConnected(connected);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9600] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-xs">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-950">
          <h2 className="text-sm font-semibold text-amber-300">
            {isEdit ? `Edit Server: ${initialProfile?.name}` : 'Connect Linux Server over Plain SSH'}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
        </div>

        {pendingHostKey ? (
          <div className="p-4 space-y-3">
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200">
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-amber-400" />
              <div>
                <div className="font-semibold">Verify SSH Host Key Fingerprint</div>
                <p className="text-slate-300 mt-1">
                  The authenticity of <span className="font-mono">{host}</span> ({pendingHostKey.keyType}) cannot be established from known_hosts.
                </p>
                <code className="block mt-2 p-2 rounded bg-slate-950 font-mono text-amber-300 break-all">
                  {pendingHostKey.fingerprint}
                </code>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">Cancel</button>
              <button onClick={() => void trustAndConnect()} disabled={busy} className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400">
                Trust Fingerprint & Connect
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Display Name</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="prod-web-01" className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100" />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Host / IP</label>
                <input required value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.50" className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100 font-mono" />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Username</label>
                <input required value={username} onChange={(e) => setUsername(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100 font-mono" />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">SSH Port</label>
                <input required value={port} onChange={(e) => setPort(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100 font-mono" />
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Authentication</label>
              <div className="flex gap-2">
                {(['key', 'password'] as AuthType[]).map((t) => (
                  <button
                    type="button"
                    key={t}
                    onClick={() => setAuthType(t)}
                    className={`px-3 py-1.5 rounded font-medium border ${
                      authType === t ? 'bg-amber-500/20 border-amber-500 text-amber-300' : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    {t === 'key' ? 'SSH Private Key' : 'Password'}
                  </button>
                ))}
              </div>
            </div>

            {authType === 'demo' ? (
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800 text-slate-400">
                Built-in Demo SSH session (simulated Linux host).
              </div>
            ) : authType === 'key' ? (
              <div className="space-y-2">
                <textarea
                  required={!isEdit}
                  rows={4}
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  placeholder={isEdit ? 'Leave blank to keep existing private key' : '-----BEGIN OPENSSH PRIVATE KEY-----'}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2.5 font-mono text-slate-200"
                />
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Key passphrase (optional)"
                  className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100"
                />
              </div>
            ) : (
              <input
                required={!isEdit}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isEdit ? 'Leave blank to keep existing password' : 'SSH password'}
                className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100"
              />
            )}

            {error && <div className="p-2 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300">{error}</div>}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">Cancel</button>
              <button
                type="button"
                disabled={busy || !name.trim() || !host.trim() || !username.trim()}
                onClick={() => void saveOnly()}
                className="px-3.5 py-1.5 rounded bg-[#367bf0] text-white font-semibold hover:bg-[#2563eb] disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save'}
              </button>
              <button type="submit" disabled={busy} className="px-3.5 py-1.5 rounded bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 disabled:opacity-50">
                {busy ? 'Connecting...' : 'Save & Connect'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
