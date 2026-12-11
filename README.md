# Anti-Pinned — Antigravity Plugin

[English](README.md) | [简体中文](README.zh-CN.md)

**Anti-Pinned** is an [Antigravity](https://antigravity.google) MCP App plugin that lets you pin frequently used Markdown and text documents in the side pane (`aux_pane`) or global sidebar (`global`), drag to reorder them, preview or reveal them in your local file explorer, and attach them to your next chat prompt in one click.

## Features

- **Compact Pinned Cards**: Displays each file's name and file size alongside quick actions without clutter.
- **Drag-and-Drop Reordering**: Hold the `⋮⋮` drag handle on any card to reorder pinned items smoothly inside the panel; order persists automatically.
- **One-Click Chat Context Attachment**: In conversation side panes, click **📎 引用 (Attach)** to queue one or more pinned documents into your next prompt via `updateModelContext`, or **➤ 发送 (Send)** to send directly.
- **Reveal in Local Explorer**: Click **📁 文件夹 (Folder)** to open the file's parent directory and highlight the file in your OS file manager (`explorer.exe /select` on Windows, `open -R` on macOS, `xdg-open` on Linux).
- **Side-Pane File Jump & Inline Preview**: Open pinned files directly in Antigravity's `fileView` pane (`↗ 打开`) or expand raw content inline (`👁 预览`).
- **Workspace `.md` Scanner & Path Drop**: Browse `.md` / `.markdown` / `.txt` files in your workspace or paste/drop a local path or `file://` URI to pin immediately.
- **Cross-Session Persistence & Theme Sync**: Pinned items are stored in `${PLUGIN_DATA}/pinned-docs.json`, and the single-file UI (`dist/app.html`) syncs automatically with Antigravity's light/dark theme variables under a strict CSP (`default-src 'none'`).

## Installation

Pre-built bundle files (`dist/server.cjs` and `dist/app.html`) are committed in this repository, so **no build step is required** to install and run the plugin (Node.js 20+ on `PATH` is required).

### Option A: Direct Install (Recommended)

Clone this repository directly into Antigravity's local plugins directory:

**Windows (PowerShell):**
```powershell
git clone https://github.com/yuboyang73/Antigravity-plugin-Anti-Pinned.git "$env:USERPROFILE\.gemini\config\plugins\anti-pinned"
```

**macOS / Linux:**
```bash
git clone https://github.com/yuboyang73/Antigravity-plugin-Anti-Pinned.git ~/.gemini/config/plugins/anti-pinned
```

Then restart Antigravity (or reload plugins in **Plugins** settings), open a conversation's right side pane `+` menu (or the left global sidebar), and select **Anti-Pinned**.

### Option B: Build from Source

```bash
npm install
npm run build
```

This runs `scripts/build.mjs` via `esbuild` to bundle:
- `dist/server.cjs`: Self-contained stdio MCP server
- `dist/app.html`: Self-contained single-file MCP App UI (`text/html;profile=mcp-app`)

## Environment Configuration (Optional)

You can customize defaults via environment variables in `mcp_config.json` if desired:

- `ANTI_PINNED_SCAN_ROOT`: Default root folder when opening **📂 浏览 .md** (defaults to current working directory or user home).
- `ANTI_PINNED_SEED_FILES`: Delimiter-separated (`;` on Windows, `:` on macOS/Linux) file paths to pre-pin on first launch before `pinned-docs.json` exists.

## MCP Tools Reference

| Tool | Visibility | Description |
| --- | --- | --- |
| `open_anti_pinned` | `model`, `app` | Main UI entrypoint (`aux_pane` & `global`); optionally pins `add_path`. |
| `list_pinned_docs` | `model`, `app` | Lists pinned files with existence, size, and line count metadata. |
| `pin_doc` | `model`, `app` | Pins a local file by absolute path or `file://` URI. |
| `unpin_doc` | `app` | Removes a document from the pinned list. |
| `reorder_pinned_docs` | `app` | Persists the new ordered list of pinned paths after dragging. |
| `reveal_in_folder` | `app` | Opens the local OS file explorer and selects the target file. |
| `read_doc_content` | `app` | Reads UTF-8 text content for inline preview or context attachment. |
| `scan_markdown_files` | `app` | Recursively scans a folder for `.md`, `.markdown`, and `.txt` files. |

## Host Capability Notes

- **Side Pane (`aux_pane`)**: Full functionality — attach to next prompt, send immediately, jump to `fileView`, reveal in local folder, preview, copy path, and drag-reorder.
- **Global Sidebar (`global`)**: Supports pinning, drag-reordering, inline preview, opening local folder, and copying paths. Conversation-specific actions (`updateModelContext` / `sendMessage`) are automatically hidden outside a conversation host.

## Project Structure

```text
.
├── assets/logo.svg        # Plugin icon
├── dist/
│   ├── app.html           # Bundled single-file MCP App UI
│   └── server.cjs         # Bundled stdio MCP server
├── scripts/build.mjs      # esbuild bundler script
├── src/
│   ├── app.html           # HTML template
│   ├── app.ts             # Frontend MCP App logic & drag-sort
│   ├── server.ts          # MCP server & file tools
│   └── styles.css         # Theme-aware styles
├── mcp_config.json        # MCP server launch config
├── plugin.json            # Antigravity plugin manifest
├── package.json
└── tsconfig.json
```

## License

[MIT](LICENSE)
