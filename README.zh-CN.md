# Anti-Pinned — Antigravity 文档固定插件

[English](README.md) | [简体中文](README.zh-CN.md)

**Anti-Pinned** 是一个面向 [Antigravity](https://antigravity.google) 的 MCP App 插件。你可以把常用的 Markdown / 文本文档（如论文修改清单、项目规范、Review Checklist 等）长期固定在对话右侧栏（`aux_pane`）或全局侧边栏（`global`）中，支持**拖动排序、本地文件夹定位、内联预览，以及一键引用到下一条对话上下文**。

## 核心功能

- **极简文件卡片**：仅保留**文件名 + 文件大小**与常用操作按钮，界面紧凑清晰。
- **拖动框上下排序**：按住卡片左侧 **`⋮⋮` 拖动框** 即可上下拖拽调整顺序，松手后自动持久化保存。
- **一键引用进对话**：在对话右侧栏点击 **📎 引用**，即可将文档挂入下一条消息的上下文标签栏（支持多选与一键清空）；也可点 **➤ 发送** 立即发送到当前对话。
- **在本地文件夹打开**：点击 **📁 文件夹** 直接唤起系统资源管理器并选中该文件（Windows 使用 `explorer.exe /select`，macOS 使用 `open -R`，Linux 使用 `xdg-open`）。
- **右侧栏跳转与内置预览**：支持在 Antigravity 文件视图中打开（`↗ 打开`），或在卡片内展开原文预览（`👁 预览`）、复制绝对路径（`📋 复制路径`）。
- **工作区 `.md` 扫描与路径固定**：点击 **📂 浏览 .md** 扫描指定目录，或直接粘贴本地路径 / 拖入 `file://` 链接快速固定。
- **持久化与主题自适应**：固定列表持久保存在 `${PLUGIN_DATA}/pinned-docs.json`；前端打包为单个自包含 HTML（`dist/app.html`），自动同步 Antigravity 深/浅色主题。

## 安装方式

仓库中已内置编译好的 `dist/server.cjs` 和 `dist/app.html`，**下载即可直接使用，无需重新编译**（需确保系统 `PATH` 中已安装 Node.js 20+）。

### 方式一：直接克隆安装（推荐）

将仓库克隆到 Antigravity 的插件目录即可：

**Windows (PowerShell)：**
```powershell
git clone https://github.com/yuboyang73/Antigravity-plugin-Anti-Pinned.git "$env:USERPROFILE\.gemini\config\plugins\anti-pinned"
```

**macOS / Linux：**
```bash
git clone https://github.com/yuboyang73/Antigravity-plugin-Anti-Pinned.git ~/.gemini/config/plugins/anti-pinned
```

安装完成后重启一次 Antigravity（或在 **Plugins** 页面重载），即可在对话右侧面板右上角 `+` 菜单或左侧全局栏找到 **Anti-Pinned**。

### 方式二：从源码自行构建

```bash
npm install
npm run build
```

构建脚本 `scripts/build.mjs` 会通过 `esbuild` 生成：
- `dist/server.cjs`：独立可运行的 stdio MCP 服务端
- `dist/app.html`：单文件内联的 MCP App 前端界面（`text/html;profile=mcp-app`）

## 可选环境变量配置

如需自定义默认扫描路径或首次启动预置文档，可在 `mcp_config.json` 中添加 `env`：

- `ANTI_PINNED_SCAN_ROOT`：点击 **📂 浏览 .md** 时的默认扫描目录（未设置时使用当前工作目录或用户主目录）。
- `ANTI_PINNED_SEED_FILES`：首次运行（尚未生成 `pinned-docs.json` 时）自动预置的文件路径列表，Windows 用 `;` 分隔，macOS/Linux 用 `:` 分隔。

## MCP 工具列表

| 工具名 | 可见范围 | 说明 |
| --- | --- | --- |
| `open_anti_pinned` | `model`, `app` | 插件 UI 主入口（支持 `aux_pane` 与 `global`），可选传入 `add_path` 立即固定。 |
| `list_pinned_docs` | `model`, `app` | 获取当前所有已固定文档及其存在状态、文件大小和行数信息。 |
| `pin_doc` | `model`, `app` | 通过本地绝对路径或 `file://` URI 固定文档。 |
| `unpin_doc` | `app` | 从固定列表中移除指定文档。 |
| `reorder_pinned_docs` | `app` | 拖拽排序后保存新的有序路径列表。 |
| `reveal_in_folder` | `app` | 在本地文件管理器中打开并高亮定位文件。 |
| `read_doc_content` | `app` | 读取文档 UTF-8 文本，用于内联预览或上下文引用。 |
| `scan_markdown_files` | `app` | 递归扫描目录下的 `.md`、`.markdown`、`.txt` 文件。 |

## 视图能力说明

- **对话右侧栏（`aux_pane`）**：完整支持全部功能，包括引用进上下文、直接发送、侧栏文件跳转、本地文件夹定位、内联预览、复制路径与拖拽排序。
- **全局侧边栏（`global`）**：支持固定/取消固定、拖拽排序、内联预览、打开本地文件夹与复制路径；因全局侧边栏不绑定具体会话，引用和发送按钮会自动隐藏。

## 目录结构

```text
.
├── assets/logo.svg        # 插件图标
├── dist/
│   ├── app.html           # 打包后的单文件 MCP App 界面
│   └── server.cjs         # 打包后的 stdio MCP 服务端
├── scripts/build.mjs      # esbuild 构建脚本
├── src/
│   ├── app.html           # HTML 模板
│   ├── app.ts             # 前端交互与拖拽排序逻辑
│   ├── server.ts          # MCP 服务端与本地文件工具
│   └── styles.css         # 主题自适应样式
├── mcp_config.json        # MCP 启动配置
├── plugin.json            # Antigravity 插件清单
├── package.json
└── tsconfig.json
```

## 开源协议

[MIT](LICENSE)
