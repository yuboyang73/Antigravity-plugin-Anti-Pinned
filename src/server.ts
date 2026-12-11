import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";

const APP_URI = "ui://anti-pinned/app.html";

interface PinnedEntry {
  path: string;
  label?: string;
  note?: string;
  pinnedAt: string;
}

interface HydratedPinnedDoc {
  path: string;
  filename: string;
  dir: string;
  label: string;
  note: string;
  pinnedAt: string;
  exists: boolean;
  sizeBytes: number;
  lineCount: number;
  modifiedAt: string | null;
}

interface StoreFile {
  version: 1;
  items: PinnedEntry[];
}

function resolveDefaultScanRoot(): string {
  const envRoot = process.env.ANTI_PINNED_SCAN_ROOT?.trim();
  if (envRoot && fs.existsSync(envRoot)) {
    return path.resolve(envRoot);
  }
  const cwd = process.cwd();
  if (cwd && fs.existsSync(cwd)) {
    return cwd;
  }
  return os.homedir();
}

function resolveDataDir(): string {
  const arg = process.argv.find((item) => item.startsWith("--data-dir="));
  const raw =
    (arg ? arg.slice("--data-dir=".length) : "") ||
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), ".gemini", "config", "plugin-data", "anti-pinned");
  const resolved = path.resolve(raw);
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

const DATA_DIR = resolveDataDir();
const STORE_PATH = path.join(DATA_DIR, "pinned-docs.json");

function normalizePathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function cleanUserPath(rawPath: string): string {
  let cleaned = rawPath.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (cleaned.startsWith("@")) {
    cleaned = cleaned.slice(1).trim();
  }
  if (/^file:\/\//i.test(cleaned)) {
    try {
      const url = new URL(cleaned);
      let decoded = decodeURIComponent(url.pathname);
      if (process.platform === "win32" && /^\/[a-zA-Z]:/.test(decoded)) {
        decoded = decoded.slice(1);
      }
      cleaned = decoded;
    } catch {
      // Keep original string if URL parsing fails
    }
  }
  return path.resolve(cleaned);
}

function loadStore(): { items: PinnedEntry[]; seededNow: boolean } {
  if (!fs.existsSync(STORE_PATH)) {
    const seedEnv = process.env.ANTI_PINNED_SEED_FILES?.trim();
    const initial: PinnedEntry[] = [];
    if (seedEnv) {
      const now = new Date().toISOString();
      for (const candidate of seedEnv.split(path.delimiter)) {
        const trimmed = candidate.trim();
        if (!trimmed) continue;
        try {
          const resolved = path.resolve(trimmed);
          if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
            initial.push({
              path: resolved,
              label: path.basename(resolved),
              pinnedAt: now,
            });
          }
        } catch {
          // Ignore unavailable seed paths
        }
      }
    }
    saveStore(initial);
    return { items: initial, seededNow: initial.length > 0 };
  }

  try {
    const raw = fs.readFileSync(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<StoreFile>;
    if (Array.isArray(parsed.items)) {
      const valid = parsed.items.filter(
        (entry): entry is PinnedEntry =>
          Boolean(entry && typeof entry.path === "string" && entry.path.trim().length > 0),
      );
      return { items: valid, seededNow: false };
    }
  } catch {
    // Fall through to empty store
  }
  return { items: [], seededNow: false };
}

function saveStore(items: PinnedEntry[]): void {
  const payload: StoreFile = { version: 1, items };
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf-8");
  fs.renameSync(tmpPath, STORE_PATH);
}

function hydrateEntry(entry: PinnedEntry): HydratedPinnedDoc {
  const resolved = path.resolve(entry.path);
  const filename = path.basename(resolved);
  const dir = path.dirname(resolved);
  let exists = false;
  let sizeBytes = 0;
  let lineCount = 0;
  let modifiedAt: string | null = null;

  try {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      exists = true;
      sizeBytes = stat.size;
      modifiedAt = stat.mtime.toISOString();
      const raw = fs.readFileSync(resolved, "utf-8");
      lineCount = raw.split(/\r?\n/).length;
    }
  } catch {
    exists = false;
  }

  return {
    path: resolved,
    filename,
    dir,
    label: entry.label?.trim() || filename,
    note: entry.note?.trim() || "",
    pinnedAt: entry.pinnedAt,
    exists,
    sizeBytes,
    lineCount,
    modifiedAt,
  };
}

function getHydratedDocs(): { docs: HydratedPinnedDoc[]; seededNow: boolean } {
  const { items, seededNow } = loadStore();
  return {
    docs: items.map(hydrateEntry),
    seededNow,
  };
}

function loadAppHtml(): string {
  const baseDir = typeof __dirname !== "undefined" ? __dirname : path.dirname(process.argv[1]);
  const candidate = path.resolve(baseDir, "app.html");
  if (!fs.existsSync(candidate)) {
    throw new Error(`Missing bundled MCP App HTML at ${candidate}`);
  }
  return fs.readFileSync(candidate, "utf-8");
}

function collectMarkdownFiles(
  rootDir: string,
  query: string,
  maxDepth = 4,
  maxResults = 120,
): Array<{ path: string; filename: string; relativePath: string; sizeBytes: number; modifiedAt: string }> {
  const resolvedRoot = cleanUserPath(rootDir);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return [];
  }

  const ignored = new Set(["node_modules", ".git", ".venv", "__pycache__", "dist", ".agents", ".github"]);
  const needle = query.trim().toLowerCase();
  const results: Array<{ path: string; filename: string; relativePath: string; sizeBytes: number; modifiedAt: string }> = [];

  function walk(currentDir: string, depth: number): void {
    if (depth > maxDepth || results.length >= maxResults) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of entries) {
      if (results.length >= maxResults) break;
      if (dirent.name.startsWith("~$")) continue;
      const fullPath = path.join(currentDir, dirent.name);
      if (dirent.isDirectory()) {
        if (!ignored.has(dirent.name)) {
          walk(fullPath, depth + 1);
        }
      } else if (dirent.isFile() && /\.(md|markdown|txt)$/i.test(dirent.name)) {
        const rel = path.relative(resolvedRoot, fullPath);
        if (!needle || dirent.name.toLowerCase().includes(needle) || rel.toLowerCase().includes(needle)) {
          try {
            const st = fs.statSync(fullPath);
            results.push({
              path: fullPath,
              filename: dirent.name,
              relativePath: rel,
              sizeBytes: st.size,
              modifiedAt: st.mtime.toISOString(),
            });
          } catch {
            // Skip unreadable file
          }
        }
      }
    }
  }

  walk(resolvedRoot, 0);
  results.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return results;
}

const server = new McpServer({
  name: "anti-pinned",
  version: "1.1.0",
});

registerAppResource(
  server,
  "Anti-Pinned Panel",
  APP_URI,
  {
    description: "Interactive side pane and sidebar widget for Anti-Pinned documents.",
    mimeType: RESOURCE_MIME_TYPE,
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
            csp: {
              connectDomains: [],
              resourceDomains: [],
            },
          },
        },
      },
    ],
  }),
);

registerAppTool(
  server,
  "open_anti_pinned",
  {
    title: "Anti-Pinned",
    description:
      "Open the Anti-Pinned panel in the side pane or sidebar to manage, reorder, reveal, preview, and attach pinned documents.",
    inputSchema: {
      add_path: z.string().optional().describe("Optional absolute file path to pin immediately."),
      label: z.string().optional().describe("Optional display label for add_path."),
      note: z.string().optional().describe("Optional short note for add_path."),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["model", "app"],
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Anti-Pinned" },
          { type: "global", title: "Anti-Pinned" },
        ],
      },
    },
  },
  async (args) => {
    let addedPath: string | null = null;
    if (args?.add_path && args.add_path.trim()) {
      const target = cleanUserPath(args.add_path);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return {
          isError: true,
          content: [{ type: "text", text: `File not found: ${target}` }],
        };
      }
      const { items } = loadStore();
      const key = normalizePathKey(target);
      const filtered = items.filter((item) => normalizePathKey(item.path) !== key);
      filtered.unshift({
        path: target,
        label: args.label?.trim() || undefined,
        note: args.note?.trim() || undefined,
        pinnedAt: new Date().toISOString(),
      });
      saveStore(filtered);
      addedPath = target;
    }

    const { docs, seededNow } = getHydratedDocs();
    const defaultScanRoot = resolveDefaultScanRoot();
    const summaryLines = docs.map((d, i) => `${i + 1}. ${d.filename} (${d.path})`);
    return {
      content: [
        {
          type: "text",
          text:
            docs.length > 0
              ? `Anti-Pinned (${docs.length}):\n${summaryLines.join("\n")}`
              : "Anti-Pinned is currently empty.",
        },
      ],
      structuredContent: {
        docs,
        seededNow,
        addedPath,
        defaultScanRoot,
      },
    };
  },
);

registerAppTool(
  server,
  "list_pinned_docs",
  {
    title: "List Pinned Docs",
    description: "List all pinned documents and their current file metadata.",
    inputSchema: {},
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["model", "app"],
      },
    },
  },
  async () => {
    const { docs } = getHydratedDocs();
    const defaultScanRoot = resolveDefaultScanRoot();
    return {
      content: [
        {
          type: "text",
          text:
            docs.length > 0
              ? docs.map((d) => `- ${d.filename}: ${d.path}`).join("\n")
              : "No pinned documents.",
        },
      ],
      structuredContent: { docs, defaultScanRoot },
    };
  },
);

registerAppTool(
  server,
  "pin_doc",
  {
    title: "Pin Document",
    description: "Pin a local file by path so it stays accessible across conversations.",
    inputSchema: {
      path: z.string().describe("Absolute path or file:// URI to pin."),
      label: z.string().optional().describe("Optional display title."),
      note: z.string().optional().describe("Optional short memo."),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["model", "app"],
      },
    },
  },
  async ({ path: rawPath, label, note }) => {
    const target = cleanUserPath(rawPath);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return {
        isError: true,
        content: [{ type: "text", text: `File not found: ${target}` }],
      };
    }

    const { items } = loadStore();
    const key = normalizePathKey(target);
    const existing = items.find((item) => normalizePathKey(item.path) === key);
    const remaining = items.filter((item) => normalizePathKey(item.path) !== key);
    remaining.unshift({
      path: target,
      label: label?.trim() || existing?.label,
      note: note?.trim() || existing?.note,
      pinnedAt: new Date().toISOString(),
    });
    saveStore(remaining);

    const { docs } = getHydratedDocs();
    return {
      content: [{ type: "text", text: `Pinned: ${target}` }],
      structuredContent: { docs, pinnedPath: target },
    };
  },
);

registerAppTool(
  server,
  "unpin_doc",
  {
    title: "Unpin Document",
    description: "Remove a file from Anti-Pinned.",
    inputSchema: {
      path: z.string().describe("File path to unpin."),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["app"],
      },
    },
  },
  async ({ path: rawPath }) => {
    const target = cleanUserPath(rawPath);
    const key = normalizePathKey(target);
    const { items } = loadStore();
    const next = items.filter((item) => normalizePathKey(item.path) !== key);
    saveStore(next);
    const { docs } = getHydratedDocs();
    return {
      content: [{ type: "text", text: `Unpinned: ${target}` }],
      structuredContent: { docs },
    };
  },
);

registerAppTool(
  server,
  "reorder_pinned_docs",
  {
    title: "Reorder Pinned Documents",
    description: "Persist a new ordered list of pinned document paths after drag-and-drop.",
    inputSchema: {
      paths: z.array(z.string()).describe("Ordered array of file paths."),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["app"],
      },
    },
  },
  async ({ paths }) => {
    const { items } = loadStore();
    const itemByKey = new Map<string, PinnedEntry>();
    for (const item of items) {
      itemByKey.set(normalizePathKey(item.path), item);
    }

    const next: PinnedEntry[] = [];
    const seen = new Set<string>();
    for (const rawPath of paths) {
      const key = normalizePathKey(cleanUserPath(rawPath));
      const found = itemByKey.get(key);
      if (found && !seen.has(key)) {
        next.push(found);
        seen.add(key);
      }
    }
    for (const item of items) {
      const key = normalizePathKey(item.path);
      if (!seen.has(key)) {
        next.push(item);
        seen.add(key);
      }
    }

    saveStore(next);
    const { docs } = getHydratedDocs();
    return {
      content: [{ type: "text", text: `Reordered ${docs.length} pinned docs.` }],
      structuredContent: { docs },
    };
  },
);

registerAppTool(
  server,
  "reveal_in_folder",
  {
    title: "Open in Local Folder",
    description: "Reveal a pinned file in the local OS file explorer (or open its parent folder).",
    inputSchema: {
      path: z.string(),
      dryRun: z.boolean().optional(),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["app"],
      },
    },
  },
  async ({ path: rawPath, dryRun = false }) => {
    const target = cleanUserPath(rawPath);
    const parentDir = path.dirname(target);
    const fileExists = fs.existsSync(target);
    const dirExists = fs.existsSync(parentDir) && fs.statSync(parentDir).isDirectory();

    if (!fileExists && !dirExists) {
      return {
        isError: true,
        content: [{ type: "text", text: `Folder not found: ${parentDir}` }],
      };
    }

    if (!dryRun) {
      if (process.platform === "win32") {
        const args = fileExists ? [`/select,${target}`] : [parentDir];
        const child = spawn("explorer.exe", args, { detached: true, stdio: "ignore" });
        child.unref();
      } else if (process.platform === "darwin") {
        const args = fileExists ? ["-R", target] : [parentDir];
        const child = spawn("open", args, { detached: true, stdio: "ignore" });
        child.unref();
      } else {
        const child = spawn("xdg-open", [parentDir], { detached: true, stdio: "ignore" });
        child.unref();
      }
    }

    return {
      content: [{ type: "text", text: `Opened folder for: ${target}` }],
      structuredContent: { target, parentDir, fileExists, dryRun },
    };
  },
);

registerAppTool(
  server,
  "read_doc_content",
  {
    title: "Read Pinned Document",
    description: "Read UTF-8 text of a pinned document for preview or model context attachment.",
    inputSchema: {
      path: z.string(),
      maxChars: z.number().int().min(500).max(100000).optional(),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["app"],
      },
    },
  },
  async ({ path: rawPath, maxChars = 24000 }) => {
    const target = cleanUserPath(rawPath);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return {
        isError: true,
        content: [{ type: "text", text: `File not found or unreadable: ${target}` }],
      };
    }
    const fullText = fs.readFileSync(target, "utf-8");
    const truncated = fullText.length > maxChars;
    const text = truncated
      ? `${fullText.slice(0, maxChars)}\n\n...[truncated; ${fullText.length} chars total]`
      : fullText;
    const lineCount = fullText.split(/\r?\n/).length;
    return {
      content: [{ type: "text", text }],
      structuredContent: {
        path: target,
        filename: path.basename(target),
        content: text,
        truncated,
        totalChars: fullText.length,
        lineCount,
      },
    };
  },
);

registerAppTool(
  server,
  "scan_markdown_files",
  {
    title: "Scan Markdown Files",
    description: "Scan a workspace directory for Markdown/text files to quickly pin.",
    inputSchema: {
      dir: z.string().optional(),
      query: z.string().optional(),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["app"],
      },
    },
  },
  async ({ dir, query = "" }) => {
    const targetDir = dir?.trim() || resolveDefaultScanRoot();
    const files = collectMarkdownFiles(targetDir, query);
    return {
      content: [{ type: "text", text: `Found ${files.length} files in ${targetDir}` }],
      structuredContent: {
        dir: cleanUserPath(targetDir),
        files,
      },
    };
  },
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Anti-Pinned MCP server error:", err);
  process.exit(1);
});
