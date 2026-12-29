# Setup and removal

See the [one-command installers](../README.md#install-once). A new installation needs Node.js 22.13 or a recent LTS. Node 22 may log an experimental SQLite warning on stderr. Protocol messages use stdout.

## Verify a release before running it

Download `prereq-mcp.tgz` and `SHA256SUMS` from the [same release](https://github.com/MathHead3/prereq-mcp/releases/tag/v1.1.0). In a clean folder with those two files, run the following on macOS or Linux.

```sh
shasum -a 256 -c SHA256SUMS
tar -tzf prereq-mcp.tgz
```

After verifying the checksum and contents, unpack the five files and run setup for your chosen clients.

```sh
tar -xzf prereq-mcp.tgz
node package/prereq.cjs setup codex claude-desktop
```

The checksum detects download errors. Review the source if you want to audit the code. A release bundle contains its dependencies and has no install hooks.

## Run from source

```sh
git clone https://github.com/MathHead3/prereq-mcp.git
cd prereq-mcp
npm ci --ignore-scripts
npm run verify
node dist/pkg/prereq.cjs setup codex
```

With the Codex CLI on your PATH, `npm run test:codex` will exercise the built server in two temporary project threads and restart the client. It uses disposable profiles, calls the MCP tools directly, and starts no model turns.

Use `claude-code` or `claude-desktop` in place of `codex` as needed. To register a live checkout directly, keep the checkout in place and choose one of the following commands. Avoid registering both a bundle and a checkout under the same server name.

```sh
codex mcp add prereq -- node "$PWD/src/main.js"
claude mcp add --transport stdio --scope user prereq -- node "$PWD/src/main.js"
```

For manual setup in an MCP client, point the executable to the absolute path of Node and the argument to your unpacked bundle. Replace the example paths below. For form-only confirmation, append `"--form"` as the second argument.

```json
{
  "mcpServers": {
    "prereq": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/package/prereq.cjs"]
    }
  }
}
```

Merge just `prereq` into your existing `mcpServers` object. For more about each client see [Codex MCP](https://developers.openai.com/codex/mcp/), [Claude Code MCP](https://code.claude.com/docs/en/mcp) and [Claude Desktop’s local server guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers).

## Check the connection

- **Codex** — Run `codex mcp get prereq --json`. Look for an enabled stdio server. Start a fresh conversation if tools haven’t refreshed.
- **Claude Code** — Run `claude mcp get prereq` in a project you already trust. The CLI can report “Not checked” in an untrusted directory even when the registration is correct. Setup uses user scope across projects.
- **Claude Desktop** — Let any running tasks finish, then fully quit and reopen Claude. In **Settings → Desktop app**, choose **Manage** beside **Extensions**. Look for `prereq` under **Local MCP servers**. Some versions show that list under **Developer**. [Local Code sessions also load the Desktop configuration](https://code.claude.com/docs/en/desktop). Use `setup claude-code` for the standalone CLI.
- **Any client** — Ask “Prereq, what do you remember about binary search?” An empty answer is expected for a new notebook. A standalone server started without arguments waits for protocol input. Use `--version` for a quick terminal check.

If Node moved after an upgrade, update the executable path in the client. If you use custom environment settings, ensure both clients point at the same absolute `PREREQ_HOME`. An old draft cannot be approved after its process exits. Ask for a new suggestion.

## Update, change mode or remove

Run setup from the new bundle to update the shared program. Existing registrations with the same command and arguments are left intact. When changing modes, remove the entry first or update its arguments manually. A different entry with the name `prereq` stops setup.

- For Codex, run `codex mcp remove prereq`.
- For Claude Code, run `claude mcp remove --scope user prereq`.
- For Claude Desktop, remove only `mcpServers.prereq` from `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS or `%APPDATA%\Claude\claude_desktop_config.json` on Windows.

After disconnecting all clients, you can remove `~/.prereq/bin`. Your notebook stays in `~/.prereq/notes.sqlite` or your custom data directory. Close clients before moving or deleting it. Keep a backup if you want to restore your notes later.
