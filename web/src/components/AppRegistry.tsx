import type { ComponentType } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Code2,
  FileText,
  Terminal,
  FolderOpen,
  Cog,
  Container,
  ScrollText,
  Clock,
  Server,
  Network,
  Globe,
  HardDrive,
  ShieldCheck,
  KeyRound,
  Package,
  GitBranch,
  Bot,
  Database,
  ServerCog,
} from 'lucide-react';
import type { AppId } from '../types';

export interface AppMeta {
  id: AppId;
  title: string;
  shortTitle: string;
  description: string;
  color: string;
  icon: ComponentType<{ className?: string }>;
  defaultSize: { w: number; h: number };
}

export const APPS: AppMeta[] = [
  { id: 'servers', title: 'All Servers', shortTitle: 'Servers', description: 'Live server cards, CPU/RAM/Disk & SSH config', color: 'text-[#6ea8fe]', icon: ServerCog, defaultSize: { w: 920, h: 560 } },
  { id: 'tasks', title: 'Task Manager', shortTitle: 'Tasks', description: 'Live processes, CPU/RAM & windows', color: 'text-lime-400', icon: Activity, defaultSize: { w: 860, h: 540 } },
  { id: 'terminal', title: 'Terminal', shortTitle: 'Terminal', description: 'Interactive SSH PTY shell', color: 'text-emerald-400', icon: Terminal, defaultSize: { w: 760, h: 460 } },
  { id: 'wsl', title: 'WSL & Local Shells', shortTitle: 'WSL', description: 'WSL1/WSL2 distros, PowerShell, CMD, Git Bash & Docker', color: 'text-emerald-300', icon: Terminal, defaultSize: { w: 960, h: 600 } },
  { id: 'files', title: 'Files (SFTP)', shortTitle: 'Files', description: 'Browse & edit remote files', color: 'text-amber-400', icon: FolderOpen, defaultSize: { w: 820, h: 500 } },
  { id: 'notepad', title: 'Notepad', shortTitle: 'Notepad', description: 'Quick notes, local & SFTP text editor', color: 'text-sky-300', icon: FileText, defaultSize: { w: 720, h: 480 } },
  { id: 'services', title: 'Services', shortTitle: 'Services', description: 'Systemd unit control', color: 'text-sky-400', icon: Cog, defaultSize: { w: 680, h: 460 } },
  { id: 'docker', title: 'Docker', shortTitle: 'Docker', description: 'Containers & live logs', color: 'text-cyan-400', icon: Container, defaultSize: { w: 720, h: 460 } },
  { id: 'logs', title: 'Logs', shortTitle: 'Logs', description: 'Journald system logs', color: 'text-violet-400', icon: ScrollText, defaultSize: { w: 760, h: 460 } },
  { id: 'cron', title: 'Cron', shortTitle: 'Cron', description: 'Scheduled crontab jobs', color: 'text-orange-400', icon: Clock, defaultSize: { w: 620, h: 400 } },
  { id: 'nginx', title: 'Nginx', shortTitle: 'Nginx', description: 'Virtual hosts & nginx -t', color: 'text-green-400', icon: Server, defaultSize: { w: 760, h: 460 } },
  { id: 'ports', title: 'Ports', shortTitle: 'Ports', description: 'Listening TCP/UDP sockets', color: 'text-indigo-400', icon: Network, defaultSize: { w: 680, h: 420 } },
  { id: 'traffic', title: 'HTTP Traffic', shortTitle: 'Traffic', description: 'Incoming/outgoing HTTP, alerts & analytics', color: 'text-emerald-300', icon: ArrowLeftRight, defaultSize: { w: 980, h: 620 } },
  { id: 'browser', title: 'Browser', shortTitle: 'Browser', description: 'Chromium internet & SSH tunnel browser', color: 'text-blue-400', icon: Globe, defaultSize: { w: 920, h: 580 } },
  { id: 'disk', title: 'Disk', shortTitle: 'Disk', description: 'Mounts & storage usage', color: 'text-yellow-400', icon: HardDrive, defaultSize: { w: 620, h: 400 } },
  { id: 'security', title: 'Login Security', shortTitle: 'Security', description: 'UFW, Fail2ban & logins', color: 'text-rose-400', icon: ShieldCheck, defaultSize: { w: 700, h: 480 } },
  { id: 'sshkeys', title: 'SSH Keys', shortTitle: 'SSH Keys', description: 'Manage authorized_keys', color: 'text-amber-300', icon: KeyRound, defaultSize: { w: 660, h: 400 } },
  { id: 'packages', title: 'Packages', shortTitle: 'Packages', description: 'Installed apt/rpm/apk', color: 'text-teal-400', icon: Package, defaultSize: { w: 620, h: 440 } },
  { id: 'git', title: 'Git', shortTitle: 'Git', description: 'Remote repo status & pull', color: 'text-orange-300', icon: GitBranch, defaultSize: { w: 660, h: 440 } },
  { id: 'vscode', title: 'ZunoCodeIDE', shortTitle: 'ZunoCodeIDE', description: 'Monaco SFTP IDE, vscode.dev & code-server', color: 'text-sky-400', icon: Code2, defaultSize: { w: 980, h: 620 } },
  { id: 'vscodeweb', title: 'VS Code Web', shortTitle: 'VS Code Web', description: 'Visual Studio Code (https://vscode.dev/)', color: 'text-[#007acc]', icon: Code2, defaultSize: { w: 1020, h: 640 } },
  { id: 'dbmanager', title: 'Zuno DB Manager', shortTitle: 'DB Manager', description: 'MySQL, MariaDB, PostgreSQL & SQLite IDE, ERD & AI', color: 'text-sky-400', icon: Database, defaultSize: { w: 1100, h: 680 } },
  { id: 's3', title: 'S3 Storage', shortTitle: 'S3', description: 'S3 buckets, objects & config', color: 'text-[#00d4ff]', icon: Database, defaultSize: { w: 800, h: 500 } },
  { id: 'mcp', title: 'MCP & AI CLIs', shortTitle: 'MCP/CLI', description: 'MCP, Gemini CLI & OpenCode', color: 'text-[#6ea8fe]', icon: Bot, defaultSize: { w: 680, h: 480 } },
  { id: 'dockersandbox', title: 'Docker Sandbox', shortTitle: 'Sandbox', description: 'Containerized Claude, OpenCode & Gemini CLIs', color: 'text-cyan-400', icon: Container, defaultSize: { w: 860, h: 580 } },
];

export const APP_MAP: Record<AppId, AppMeta> = Object.fromEntries(APPS.map((a) => [a.id, a])) as Record<AppId, AppMeta>;
