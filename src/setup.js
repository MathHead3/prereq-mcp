// Called only by the explicit "setup" command. The MCP tools cannot install
// software, run commands, change host settings or choose a file path.
import { spawnSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { NoteError } from './learning.js';

const clients = ['codex', 'claude-code', 'claude-desktop'];
const conflict = () => new NoteError('A different prereq entry exists. Review that entry in your client first. No client settings were replaced.');
function directory(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new NoteError('Expected a real installation directory.');
}

function regularFile(file) {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new NoteError('Expected a regular file. Check your installation directory.');
    return readFileSync(file);
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function atomicWrite(file, bytes, before) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
  try {
    const current = regularFile(file);
    if (before === null ? current !== null : !current?.equals(before)) {
      throw new NoteError('A file changed during setup. Try again.');
    }
    renameSync(tmp, file);
  } finally { if (existsSync(tmp)) unlinkSync(tmp); }
}

function nodeCommand() {
  // Keep the stable bin path across package-manager updates when it resolves
  // to the very Node executable running this installer.
  for (const entry of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(entry)) continue;
    const file = join(entry, process.platform === 'win32' ? 'node.exe' : 'node');
    try { if (realpathSync(file) === realpathSync(process.execPath)) return file; } catch {}
  }
  return process.execPath;
}

export function desktopFile(platform = process.platform, home = homedir(), appData = process.env.APPDATA) {
  const base = platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : platform === 'win32' ? appData : null;
  if (!base || !isAbsolute(base)) throw new NoteError('Claude Desktop setup supports macOS and Windows. See the manual stdio configuration.');
  return join(base, 'Claude', 'claude_desktop_config.json');
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
function sameCommand(a, b) {
  return a?.command === b.command && JSON.stringify(a.args) === JSON.stringify(b.args);
}

export function planDesktop(file, server) {
  const before = regularFile(file);
  let config;
  try { config = before === null ? {} : JSON.parse(before.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new NoteError('Claude Desktop config is invalid JSON. No changes made.'); }
  if (!object(config) || ('mcpServers' in config && !object(config.mcpServers))) throw conflict();
  config.mcpServers ??= {};
  if (Object.hasOwn(config.mcpServers, 'prereq')) {
    if (!sameCommand(config.mcpServers.prereq, server)) throw conflict();
    return () => 'already configured';
  }
  config.mcpServers.prereq = server;
  return () => {
    directory(dirname(file));
    atomicWrite(file, JSON.stringify(config, null, 2) + '\n', before);
    return 'connected';
  };
}

function run(command, args) {
  const proc = spawnSync(command, args, { encoding: 'utf8', shell: false, timeout: 30000 });
  if (proc.error) throw new NoteError('Could not start ' + command + '. Check that its CLI is on PATH or use the manual setup.');
  return proc;
}

export function planCli(client, server, invoke = run) {
  const codex = client === 'codex';
  const command = codex ? 'codex' : 'claude';
  const current = invoke(command, ['mcp', 'get', 'prereq', ...(codex ? ['--json'] : [])]);
  if (current.status === 0) {
    if (codex) {
      const config = JSON.parse(current.stdout);
      if (!sameCommand(config.transport, server) || !config.enabled) throw conflict();
    } else {
      const lines = current.stdout.trim().split(/\r?\n/).map(line => line.trim());
      if (!lines.includes('Command: ' + server.command) || !lines.includes('Args: ' + server.args.join(' '))) throw conflict();
    }
    return () => 'already configured';
  }
  const output = current.stderr + '\n' + current.stdout;
  if (!/no (?:mcp )?server (?:named |found)|server .+ not found/i.test(output)) {
    throw new NoteError('Could not check the ' + client + ' configuration. Check its MCP settings.');
  }
  const flags = codex ? [] : ['--transport', 'stdio', '--scope', 'user'];
  return () => {
    const installed = invoke(command, ['mcp', 'add', ...flags, 'prereq', '--', server.command, ...server.args]);
    if (installed.status !== 0) throw new NoteError('Could not register prereq with ' + client + '. Check its MCP settings.');
    return 'connected';
  };
}

export function setup(options) {
  const requested = [...new Set(options.filter(x => x !== '--form'))];
  if (!requested.length || requested.some(x => !clients.includes(x))) {
    throw new NoteError('Choose one or more clients: setup codex | claude-code | claude-desktop [--form]');
  }
  const entry = realpathSync(process.argv[1]);
  if (basename(entry) !== 'prereq.cjs') {
    throw new NoteError('Use the release bundle for setup, or run npm run build and then node dist/pkg/prereq.cjs setup <client>.');
  }
  const root = join(homedir(), '.prereq'), bin = join(root, 'bin');
  const server = { command: nodeCommand(), args: [join(bin, 'prereq.cjs'), ...(options.includes('--form') ? ['--form'] : [])] };
  const plans = requested.map(client => [client, client === 'claude-desktop'
    ? planDesktop(desktopFile(), server) : planCli(client, server)]);
  directory(root);
  directory(bin);
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'prereq.cjs']) {
    const data = regularFile(join(dirname(entry), name));
    if (!data) throw new NoteError('Incomplete release bundle. Install from the release archive.');
    const target = join(bin, name);
    const previous = regularFile(target);
    if (!data.equals(previous ?? Buffer.alloc(0))) atomicWrite(target, data, previous);
  }
  for (const [client, apply] of plans) console.log(client + ' — ' + apply());
  console.log('Start a new Codex chat or restart your Claude client to load Prereq.');
}
