# Prereq

**Learn from the project you’re already building.** Ask Codex or Claude about a decision in your code. Get a direct answer in the same chat. Save a short note only when it’s useful.

> **You** · Prereq, why do we check the request ID before rendering search results?
>
> **Assistant** · Say you type “ca” and then “cat”. The “ca” request might finish last. Checking the ID tells the page which response belongs to your latest search, even when the requests finish out of order.

That’s a complete interaction. Practice and memory are optional. Prereq is a local [MCP](https://modelcontextprotocol.io/) server. Your existing assistant provides the explanations. You don’t need a Prereq account, dashboard or extra API key.

## Install once

Use Node.js 22.13+ or a newer LTS. Run the command for your client in a terminal. For Codex or Claude Code, have that client’s CLI on your PATH.

**Codex**

```sh
npx -y https://github.com/MathHead3/prereq-mcp/releases/download/v1.1.0/prereq-mcp.tgz setup codex
```

**Claude Code**

```sh
npx -y https://github.com/MathHead3/prereq-mcp/releases/download/v1.1.0/prereq-mcp.tgz setup claude-code
```

**Claude Desktop** on macOS or Windows

```sh
npx -y https://github.com/MathHead3/prereq-mcp/releases/download/v1.1.0/prereq-mcp.tgz setup claude-desktop
```

You can name several clients in one command, for example `setup codex claude-desktop`. Setup copies a self-contained program into `~/.prereq/bin` and registers a local stdio server called `prereq`. The client starts it directly with Node on subsequent launches. Open a fresh Codex chat or restart your Claude client. Your client controls tool permissions.

## Just ask

| What you want | What to say |
| --- | --- |
| An explanation | “Prereq, explain why this update can race. No quiz.” |
| One question | “Prereq, test me once on this search bug.” |
| A starting point | “Prereq, I took linear algebra and remember dot products, but projections are rusty. Suggest a note.” |
| A note from your reasoning | “Prereq, what did I explain on my own here? Suggest one note.” |
| Recall in a different project | “Prereq, what do you remember about request order?” |
| Removal | “Prereq, forget my request order note from Search.” |

The assistant is instructed to stay out of ordinary coding and debugging. When you ask for a review, your assistant can ask one prediction, offer a hint if needed and give feedback on your reasoning.

### How a note helps in another project

Suppose you saved “I remember dot products, but projections are rusty.” Later, while building a transformer, you ask **“Prereq, what does `Q @ K.T` do here?”** Your assistant can look up the relevant math in the same call and start from the part you remember.

> Each entry is a dot product. Row 3 compares the third token’s query with every token’s key. If column 7 has the highest score, token 7 is the strongest match for token 3 before masking. The projections are the learned transformations that produced those queries and keys.

The note helps choose the explanation. It doesn’t count as evidence that you’ve already learned attention.

### You control the notebook

A draft might say **“Search / Request order · With one hint, I explained how a late response could overwrite newer results.”** Reply **save**, **change ‘one hint’ to ‘a worked example’**, or **skip**. Edits get a new preview. Ignoring a draft leaves nothing in the notebook. Each project and concept has one current note. Replacing or forgetting one requires a separate decision.

- **Chat mode** is the default. The assistant must wait for your reply before resolving a draft. The server enforces separate proposal and resolution calls, but it cannot independently verify who approved a chat reply. Use a trusted client and keep its tool approvals enabled.
- **Form mode** requires the client to present an MCP confirmation form for each change. Append `--form` to your setup command on the first install. If the client lacks form support, lookups still work and writes are refused. This mode has no agent-callable resolution tool.

## What stays local

Approved notes are stored as plain SQLite data in `~/.prereq/notes.sqlite`. Clients running as the same user on the same computer share them. Use an absolute `PREREQ_HOME` in the server environment to choose a separate notebook. Pending drafts stay in the server process for up to 30 minutes and disappear on restart.

The server has no network listener, model API, telemetry, repository crawler or chat-history access. It receives the tool arguments sent by the client. A lookup returns at most three relevant notes to that client, which may send them to its model. Your chat provider’s own retention rules still apply. Keep secrets and sensitive details out of prompts and notes. The standalone Prereq course app’s browser data stays separate.

## For developers

- [Install from source, verify a release or remove Prereq](docs/setup.md)
- [Tools, prompts and the note lifecycle](docs/protocol.md)
- [MIT license](LICENSE)
