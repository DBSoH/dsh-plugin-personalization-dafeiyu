# dsh-plugin-personalization-dafeiyu

English | [简体中文](README.zh.md)

A lightweight, native **DeepSeek Harness (`dsh`)** plugin that lets you choose what the assistant should remember and how it responds — with **switchable persona presets**, **main-chat vs. global scope control**, and **KV-cache-friendly prompt injection**.

## Features

- **Native Settings page (`Settings → Personalization`)**: Matches DeepSeek Harness light/dark themes and layout tokens with zero external dependencies.
- **Multiple persona presets**: Create, switch via dropdown, rename, duplicate, and delete persona presets without losing unsaved edits while switching.
- **Flexible scope (`Main chat only` / `Global`)**:
  - **Main chat only (default)**: Injects personalization only into main conversations (`session.header.origin !== 'subagent'`), keeping delegated subagents fast, focused, and prefix-cacheable.
  - **Global (incl. subagents)**: Applies your active preset across main conversations and all subagents.
- **KV-Cache-friendly by design**:
  - Injected via `ctx.systemPrompt.section` at **`order: 10250`** (right after all built-in Harness identity, tool policies, and deployment suffix), so editing or switching presets **never invalidates** the reusable built-in system prompt prefix cache.
  - Uses volatile live configuration (`.volatile()`), so saving takes effect on the **very next turn** via DeepSeek Harness's append-only system delta without restarting DSH or breaking earlier conversation KV cache.
  - Uses `interpolate: false`, so literal `{{braces}}`, custom tags like `【PERSONA_CONFIG】`, Markdown, and code snippets never fail prompt assembly.
- **Coexists with `AGENTS.md`**: Does not touch `~/.dsh/AGENTS.md` or project-level `AGENTS.md` files.

## Installation

Requires **DeepSeek Harness `>= 0.3.0-rc.1`** (`engines.dsh: "^0.3.0-rc.1"`).

### Option 1: Install from GitHub in DSH Desktop UI

1. Open DeepSeek Harness Desktop.
2. Go to **Plugins** → **Add plugin**.
3. Enter:
   ```text
   github:DBSoH/dsh-plugin-personalization-dafeiyu
   ```
4. Enable the plugin if not already enabled.

### Option 2: Install via DSH CLI

```bash
dsh plugin add github:DBSoH/dsh-plugin-personalization-dafeiyu
```

### Option 3: Install from Release Tarball (`.tgz`)

Download `dsh-plugin-personalization-dafeiyu-<version>.tgz` from the [GitHub Releases](https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu/releases) page, then install it via **Plugins → Add plugin** or:

```bash
dsh plugin add ./dsh-plugin-personalization-dafeiyu-0.1.0.tgz
```

### Option 4: Install from a Local Checkout

Clone this repository and select the local folder in **Plugins → Add plugin**, or run:

```bash
dsh plugin add /absolute/path/to/dsh-plugin-personalization-dafeiyu
```

## Usage

1. Open **Settings** in DeepSeek Harness and select **Personalization** in the left sidebar.
2. Toggle **Enable personalization** on or off at any time (turning it off keeps all presets saved).
3. Choose **Apply scope**: **Main chat only** or **Global (incl. subagents)**.
4. Select, create, rename, duplicate, or delete presets using the preset dropdown bar.
5. Edit your custom instructions and click **Save** (or press `Ctrl+S` / `Cmd+S`). Your changes take effect on the next turn.

## Configuration

All fields are volatile and managed live through `Settings → Personalization` (or via your profile's `cordis.patch.yml` under row id `personalization-dafeiyu`):

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Master switch for injecting the active preset |
| `scope` | `'main-only' \| 'global'` | `'main-only'` | Whether to inject only in main chats or globally including subagents |
| `activePresetId` | `string` | `'default'` | ID of the currently active preset |
| `presets` | `Array<{ id, name, instructions }>` | `[{ id: 'default', name: '默认预设', instructions: '' }]` | List of saved persona presets |

## Development & Packaging

This bundle requires no build step or runtime npm dependencies:

```bash
# Run unit & manifest tests
npm test

# Build an installable .tgz bundle archive
npm pack
```

## License

[MIT](LICENSE) © 2026 DBSoH
