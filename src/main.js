#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, version } from './server.js';
import { NoteError } from './learning.js';
import { setup } from './setup.js';

const help = `Prereq ${version} — on-demand learning in your project chat

  prereq-mcp                                       Start the stdio MCP server
  prereq-mcp --form                                Require host approval forms
  prereq-mcp setup codex                           Register with Codex
  prereq-mcp setup claude-code                     Register with Claude Code
  prereq-mcp setup claude-desktop                  Register with Claude Desktop

Setup accepts multiple clients and an optional --form flag.
Notes stay in ~/.prereq/notes.sqlite or an absolute PREREQ_HOME directory.`;

async function main([command, ...args]) {
  if (command === 'setup') return setup(args);
  if (command === '--help' || command === '-h') return console.log(help);
  if (command === '--version' || command === '-v') return console.log(version);
  if (args.length || (command && command !== '--form')) throw new NoteError(help);
  const server = createServer(command ? { confirmation: 'form' } : {});
  await server.connect(new StdioServerTransport());
}

main(process.argv.slice(2)).catch(error => {
  console.error(error instanceof NoteError ? error.message : 'Prereq could not start. Check permissions, client configuration and Node version.');
  process.exitCode = 1;
});
