import { useEffect, useState } from 'react';
import { Bot, Check, Container, Copy, Terminal } from 'lucide-react';
import { api } from '../api';
import { DockerSandboxApp } from './DockerSandboxApp';
import type { MCPInfo } from '../types';

export function MCPApp({ serverId, onOpenTerminal }: { serverId: string | null; onOpenTerminal: () => void }) {
  const [info, setInfo] = useState<MCPInfo | null>(null);
  const [tab, setTab] = useState<'gemini' | 'opencode' | 'tools' | 'sandbox'>('gemini');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void api.mcpInfo().then(setInfo);
  }, []);

  const copyText = async (txt: string) => {
    await navigator.clipboard.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!info) return <div className="p-4 text-xs text-slate-400">Loading MCP & CLI configuration...</div>;

  const activeSnippet =
    tab === 'gemini'
      ? JSON.stringify(info.geminiCli.snippet, null, 2)
      : JSON.stringify(info.opencodeCli.snippet, null, 2);

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-[#070b14]">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-[#00d4ff]" />
          <span className="font-semibold text-slate-100">MCP Server + AI CLIs</span>
          <span className="px-1.5 py-0.5 rounded bg-[#367bf0]/20 text-[#6ea8fe] font-mono text-[10px]">stdio JSON-RPC 2.0</span>
        </div>
        <button
          onClick={onOpenTerminal}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#367bf0] text-white font-medium hover:bg-[#2563eb]"
        >
          <Terminal className="w-3.5 h-3.5" /> Open Terminal
        </button>
      </div>

      <div className="flex border-b border-slate-800 bg-slate-900/60 px-2 pt-1.5 gap-1">
        {[
          { id: 'gemini', label: 'Gemini CLI' },
          { id: 'opencode', label: 'OpenCode CLI' },
          { id: 'tools', label: `MCP Tools (${info.tools.length})` },
          { id: 'sandbox', label: 'Docker Sandbox' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as 'gemini' | 'opencode' | 'tools' | 'sandbox')}
            className={`px-3 py-1.5 rounded-t-lg font-medium transition inline-flex items-center gap-1.5 ${
              tab === t.id
                ? 'bg-[#0b111e] text-[#6ea8fe] border-t border-x border-[#367bf0]/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.id === 'sandbox' && <Container className="w-3.5 h-3.5 text-cyan-400" />}
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'sandbox' ? (
        <div className="flex-1 min-h-0">
          <DockerSandboxApp serverId={serverId} />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#0b111e]">
        {tab === 'tools' ? (
          <div className="divide-y divide-slate-800/70 rounded-lg border border-slate-800 bg-slate-950/60">
            {info.tools.map((tool) => (
              <div key={tool.name} className="px-3 py-2">
                <div className="font-mono font-semibold text-[#00d4ff]">{tool.name}</div>
                <div className="text-slate-400 mt-0.5">{tool.description}</div>
              </div>
            ))}
          </div>
        ) : (
          <>
            <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-1.5">
              <div className="text-slate-300 font-medium">
                {tab === 'gemini' ? 'Gemini CLI' : 'OpenCode CLI'} MCP Configuration
              </div>
              <div className="text-slate-400">
                Add this to{' '}
                <code className="px-1.5 py-0.5 rounded bg-slate-900 text-[#6ea8fe] font-mono">
                  {tab === 'gemini' ? info.geminiCli.configPath : info.opencodeCli.configPath}
                </code>{' '}
                or run <code className="font-mono text-emerald-400">zuno cli-config</code>.
              </div>
            </div>

            <div className="relative rounded-lg border border-slate-800 bg-slate-950 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 bg-slate-900/60">
                <span className="font-mono text-[11px] text-slate-400">
                  {tab === 'gemini' ? 'settings.json' : 'opencode.json'}
                </span>
                <button
                  onClick={() => void copyText(activeSnippet)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-3 font-mono text-[11px] text-slate-200 overflow-x-auto">{activeSnippet}</pre>
            </div>

            <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-1.5 font-mono text-[11px]">
              <div className="text-slate-300 font-sans font-medium text-xs">Quick CLI Usage</div>
              {tab === 'gemini' ? (
                <>
                  <div className="text-slate-400"># Install & launch Gemini CLI with Zuno MCP</div>
                  <div className="text-emerald-400">npm install -g @google/gemini-cli</div>
                  <div className="text-[#00d4ff]">gemini</div>
                </>
              ) : (
                <>
                  <div className="text-slate-400"># Install & launch OpenCode CLI with Zuno MCP</div>
                  <div className="text-emerald-400">npm install -g opencode-ai</div>
                  <div className="text-[#00d4ff]">opencode</div>
                </>
              )}
            </div>
          </>
        )}
        </div>
      )}
    </div>
  );
}
