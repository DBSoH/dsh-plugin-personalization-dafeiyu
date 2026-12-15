# dsh-plugin-personalization-dafeiyu

English | [简体中文](README.zh.md)

![Text-free illustration: three overlapping persona preset cards on the left, the selected card connecting to a highlighted tail section of a system prompt card on the right, whose earlier sections stay locked for caching](docs/preview.svg)

A lightweight, native **DeepSeek Harness (`dsh`)** plugin that lets you choose what the assistant should remember and how it responds — with **switchable persona presets**, **main-chat vs. global scope control**, and **KV-cache-friendly prompt injection**.

## Features

- **Native Settings page (`Settings → Personalization`)**: uses the host shell, current `--dsw-alias-*` theme tokens, localized copy, and its own sidebar icon. No external dependencies or build step are required at runtime.
- **Multiple persona presets**: create, switch via dropdown, rename, duplicate, and delete presets. Edits stay staged until you save, and deleting the last remaining preset is disabled.
- **Flexible scope (`Main chat only` / `Global (incl. subagents)`)**
  - **Main chat only (default)**: injects personalization only into main conversations (`session.header.origin !== 'subagent'`), keeping delegated subagents focused and prefix-cacheable. Side and rewind sessions still count as main conversations.
  - **Global (incl. subagents)**: applies the active preset to main conversations and all delegated subagents.
- **KV-cache-friendly by design**
  - Appends through `ctx.systemPrompt.section()` at runtime `ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 50` (fallback `10250`), after the built-in Harness identity, tool policies, and deployment persona suffix. Editing or switching a preset leaves the built-in sections byte-identical; actual cache reuse still depends on the model provider and adapter preserving that prefix.
  - All user-facing config fields are volatile and read live, so saving takes effect on the next model request through the prompt system's append-only delta without restarting DSH or rewriting earlier conversation history.
  - Uses `interpolate: false`, so literal `{{braces}}`, custom tags like `【PERSONA_CONFIG】`, Markdown, and code snippets never fail prompt assembly.
- **Truthful change notices**: the static replacement notice says to follow any instructions shown below and that earlier personalization instructions no longer apply when none are shown — so disabling or clearing is not misrepresented as new guidance. Unloading the plugin emits a retirement notice.
- **Safe staged editing**: a dirty draft is preserved when the Host publishes a new revision. Save fences with the revision read before editing, so a concurrent update is reported instead of being silently overwritten. Use **Discard** to load the latest Host state. While all draft-editing controls are disabled during a save, press `Ctrl+S` / `Cmd+S` with focus inside the Personalization page to save.
- **Accessible controls and unique ids**: native buttons, `role="switch"` with `aria-checked`, a labelled radio group with arrow-key navigation and roving tab stops, a labelled textarea, visible focus rings, and per-instance DOM ids via `useId()`.
- **Coexists with `AGENTS.md`**: does not touch global or project-level `AGENTS.md` files.
- **Local and predictable data flow**: presets are stored only in your DSH profile. The active instructions are sent to your configured model provider as part of the system prompt; this plugin makes no additional network requests.

## Requirements

Requires **DeepSeek Harness `>= 0.3.0-rc.2`** (`engines.dsh: "^0.3.0-rc.2"`). Verified against DSH `0.3.0-rc.2`.

## Installation

### Option 1: Install from GitHub in DSH Desktop UI

1. Open DeepSeek Harness Desktop.
2. Go to **Plugins** → **Add plugin**.
3. Enter:
   ```text
   github:DBSoH/dsh-plugin-personalization-dafeiyu
   ```
4. Enable the plugin if it is not already enabled, then confirm **Personalization** under **Settings**.

### Option 2: Install via DSH CLI

Use the profile that runs the harness (the Desktop app uses `desktop`; replace it with your own profile name when needed):

```bash
dsh plugin --profile desktop add github:DBSoH/dsh-plugin-personalization-dafeiyu
```

### Option 3: Install from a Release Tarball (`.tgz`)

Download `dsh-plugin-personalization-dafeiyu-0.2.0.tgz` from the [GitHub Releases](https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu/releases) page, then use **Plugins → Add plugin** or:

```bash
dsh plugin --profile desktop add ./dsh-plugin-personalization-dafeiyu-0.2.0.tgz
```

### Option 4: Install from a Local Checkout

Clone the repository and select the local folder in **Plugins → Add plugin**, or run:

```bash
dsh plugin --profile desktop add /absolute/path/to/dsh-plugin-personalization-dafeiyu
```

## Updates from the Plugins page

This repository publishes its own DSH plugin index so a copy installed from it can be updated without copying files or using the CLI:

1. Open **Plugins → Discover**. If the Discover tab is missing, enable **Custom plugin indexes** under **Experimental plugins** first.
2. Open the index menu and choose **Manage index sources…**, then add:

   ```text
   https://raw.githubusercontent.com/DBSoH/dsh-plugin-personalization-dafeiyu/main/plugin-index.json
   ```

3. Select the **Personalization (dafeiyu) updates** index, open **Personalization**, and choose **Install**. The index pins an exact Git commit.
4. When a newer version is published, the card on **Discover** shows **Update available** and an **Update** button, and the page lists the available versions. Confirm **Update** to replace the pinned Git commit. Saved presets and DSH configuration stay intact.

Only a copy installed from this index's pinned Git commit can be updated from the index; copies installed from a local folder, link, tarball, or a branch count as another source and show no update action. A copy later installed from an npm registry gets the **Versions** section on its **Installed** page as well.

Maintainer release step: bump the version, commit and push the code, then run `npm run build:index`, commit `plugin-index.json`, and push it. Existing versions stay in the index so older releases remain installable.

## Usage

1. Open **Settings** in DeepSeek Harness and select **Personalization** in the left sidebar. The same page is also reachable from this bundle's entry on the **Plugins** page.
2. Toggle **Enable personalization** on or off at any time. Turning it off stops future injection and keeps all presets saved, including unsaved drafts if you have not saved them yet.
3. Choose **Apply scope**: **Main chat only** or **Global (incl. subagents)**.
4. Select, create, rename, duplicate, or delete presets using the preset bar. Use **Clear text** to empty the active preset's instructions.
5. Edit **Custom instructions**, then click **Save** or press `Ctrl+S` / `Cmd+S` while focus is inside the Personalization page. Changes take effect on the next model request.

## Configuration

All fields are volatile and managed live through **Settings → Personalization** (or through your profile's `cordis.patch.yml` under row id `personalization-dafeiyu`):

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Master switch for injecting the active preset |
| `scope` | `'main-only' \| 'global'` | `'main-only'` | Whether to inject only in main chats or globally including subagents |
| `activePresetId` | `string` | `'default'` | ID of the currently active preset |
| `presets` | `Array<{ id, name, instructions }>` | `[{ id: 'default', name: '默认预设', instructions: '' }]` | Saved persona presets; instruction text is injected literally |

## Behavior notes and limitations

- Existing conversation history may still contain earlier system-prompt messages. When personalization changes to different text (including clearing or disabling it), DSH appends a replacement notice and the current section text. If personalization is turned off or empty, the notice tells the model that earlier personalization instructions no longer apply. Unloading the plugin sends the retirement notice to sessions that previously received the section.
- The **Main chat only** scope checks `session.header.origin === 'subagent'`; forked/rewound/side main sessions continue to receive the preset.
- The settings UI and display metadata are available in Simplified Chinese and English. Other interface languages fall back through the host locale chain to English.
- A validation or concurrency rejection keeps your draft in place. The failure message suggests **Discard** to load the latest configuration before editing again; a transport-level failure can be retried with **Save**.

## Development & Packaging

This bundle requires no build step or runtime npm dependencies. Tests use Node.js's built-in test runner and hook facilities (Node.js 22.15+):

```bash
# Run unit, Host API, Client interaction, and metadata checks
npm test

# Refresh plugin-index.json after a version commit (pins HEAD for Discover updates)
npm run build:index

# Build an installable .tgz bundle archive
npm pack
```

## License

[MIT](LICENSE) © 2026 DBSoH
