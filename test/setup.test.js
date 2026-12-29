import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { desktopFile, planCli, planDesktop } from '../src/setup.js';

const server = { command: '/bin/node', args: ['/a directory/prereq.cjs'] };
function config(t) {
  const dir = mkdtempSync(join(tmpdir(), 'prereq-setup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = desktopFile('darwin', dir);
  mkdirSync(dirname(file), { recursive: true });
  return file;
}
const write = (file, data) => writeFileSync(file, JSON.stringify(data));
const read = file => JSON.parse(readFileSync(file, 'utf8'));

test('Desktop setup keeps other settings and handles absent files and retries', t => {
  const file = config(t);
  assert.equal(planDesktop(file, server)(), 'connected');
  assert.deepEqual(read(file), { mcpServers: { prereq: server } });
  const other = { mcpServers: { docs: { command: 'example' } }, preferences: { theme: 'light' } };
  write(file, other);
  planDesktop(file, server)();
  assert.deepEqual(read(file), { ...other, mcpServers: { ...other.mcpServers, prereq: server } });
  const bytes = readFileSync(file);
  assert.equal(planDesktop(file, server)(), 'already configured');
  assert.deepEqual(readFileSync(file), bytes);
  assert.equal(desktopFile('win32', '', dirname(file)), join(dirname(file), 'Claude', 'claude_desktop_config.json'));
  assert.throws(() => desktopFile('linux'), /manual/);
});

test('invalid, conflicting or concurrently modified Desktop config stays intact', t => {
  const file = config(t);
  for (const existing of [null, [], { mcpServers: 'bad' }, { mcpServers: { prereq: { command: 'other' } } }]) {
    write(file, existing);
    assert.throws(() => planDesktop(file, server));
    assert.deepEqual(read(file), existing);
  }
  writeFileSync(file, 'broken');
  assert.throws(() => planDesktop(file, server), /invalid JSON/);
  assert.equal(readFileSync(file, 'utf8'), 'broken');
  write(file, {});
  const apply = planDesktop(file, server);
  write(file, { updated: true });
  assert.throws(apply, /changed/);
  assert.deepEqual(read(file), { updated: true });
});

test('CLI setup uses exact executable arguments, user scope and no shell interpolation', () => {
  for (const client of ['codex', 'claude-code']) {
    const calls = [];
    const plan = planCli(client, server, (command, args) => {
      calls.push([command, ...args]);
      return args[1] === 'get' ? { status: 1, stdout: '', stderr: client === 'codex'
        ? "No MCP server named 'prereq' found." : 'No MCP server found with name: prereq' } : { status: 0 };
    });
    assert.equal(calls.length, 1);
    assert.equal(plan(), 'connected');
    const prefix = client === 'codex' ? ['codex', 'mcp', 'add']
      : ['claude', 'mcp', 'add', '--transport', 'stdio', '--scope', 'user'];
    assert.deepEqual(calls[1], [...prefix, 'prereq', '--', server.command, ...server.args]);
  }
});

test('CLI setup fails closed on unrelated entries and errors', () => {
  assert.throws(() => planCli('codex', server, () => ({ status: 0, stdout: '{"transport":{"type":"http"}}' })));
  assert.throws(() => planCli('claude-code', server, () => ({ status: 0, stdout: 'Command: other' })));
  assert.throws(() => planCli('codex', server, () => ({ status: 1, stderr: 'config error' })));
  assert.equal(planCli('codex', server, () => ({
    status: 0, stdout: JSON.stringify({ enabled: true, transport: server }),
  }))(), 'already configured');
  assert.equal(planCli('claude-code', server, () => ({
    status: 0, stdout: '  Command: /bin/node\n  Args: /a directory/prereq.cjs',
  }))(), 'already configured');
});
