import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  McpUiHostCapabilities,
  McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod/v4";

interface PinnedDoc {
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

interface ScannedFile {
  path: string;
  filename: string;
  relativePath: string;
  sizeBytes: number;
  modifiedAt: string;
}

interface AttachedItem {
  doc: PinnedDoc;
  content: string;
}

interface DragState {
  sourceIndex: number;
  targetIndex: number;
  placeAfter: boolean;
  active: boolean;
  startY: number;
}

const ToggleAuxResultSchema = z.object({ isError: z.boolean().optional() }).passthrough();

const app = new App({ name: "Anti-Pinned", version: "1.1.0" });

let docs: PinnedDoc[] = [];
let defaultScanRoot = "";
let hostCaps: McpUiHostCapabilities | undefined;
let scannerOpen = false;
let scanFiles: ScannedFile[] = [];
let dragState: DragState | null = null;
const expandedPreviews = new Map<string, string>();
const attachedDocs = new Map<string, AttachedItem>();

const modeSubtitleEl = document.getElementById("mode-subtitle") as HTMLParagraphElement;
const attachedTrayEl = document.getElementById("attached-tray") as HTMLElement;
const attachedCountEl = document.getElementById("attached-count") as HTMLSpanElement;
const attachedChipsEl = document.getElementById("attached-chips") as HTMLDivElement;
const btnClearAttached = document.getElementById("btn-clear-attached") as HTMLButtonElement;
const dropZoneEl = document.getElementById("drop-zone") as HTMLElement;
const pinFormEl = document.getElementById("pin-form") as HTMLFormElement;
const pinPathInput = document.getElementById("pin-path-input") as HTMLInputElement;
const toastEl = document.getElementById("toast") as HTMLDivElement;
const btnBrowse = document.getElementById("btn-browse") as HTMLButtonElement;
const btnRefresh = document.getElementById("btn-refresh") as HTMLButtonElement;
const scannerPanelEl = document.getElementById("scanner-panel") as HTMLElement;
const scanDirInput = document.getElementById("scan-dir-input") as HTMLInputElement;
const scanQueryInput = document.getElementById("scan-query-input") as HTMLInputElement;
const btnScanRun = document.getElementById("btn-scan-run") as HTMLButtonElement;
const scanResultsEl = document.getElementById("scan-results") as HTMLDivElement;
const docsListEl = document.getElementById("docs-list") as HTMLElement;

let toastTimer: number | undefined;

function showToast(message: string, kind: "info" | "success" | "error" = "info"): void {
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.className = `toast ${kind}`;
  toastTimer = window.setTimeout(() => {
    toastEl.className = "toast hidden";
  }, 3600);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function toFileUri(localPath: string): string {
  const normalized = localPath.replace(/\\/g, "/");
  const segments = normalized.split("/");
  const encoded = segments
    .map((seg, idx) => {
      if (idx === 0 && /^[a-zA-Z]:$/.test(seg)) return seg;
      return encodeURIComponent(seg);
    })
    .join("/");
  return encoded.startsWith("/") ? `file://${encoded}` : `file:///${encoded}`;
}

function extractStructuredDocs(result: unknown): void {
  if (!result || typeof result !== "object") return;
  const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
  if (!sc) return;
  if (Array.isArray(sc.docs)) {
    docs = sc.docs as PinnedDoc[];
  }
  if (typeof sc.defaultScanRoot === "string" && sc.defaultScanRoot.trim()) {
    defaultScanRoot = sc.defaultScanRoot;
    if (!scanDirInput.value.trim()) {
      scanDirInput.value = defaultScanRoot;
    }
  }
}

function canAttachContext(): boolean {
  return Boolean(hostCaps?.updateModelContext);
}

function canSendChatMessage(): boolean {
  return Boolean(hostCaps?.message);
}

function applyThemeContext(ctx?: McpUiHostContext): void {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  updateSubtitle();
}

function updateSubtitle(): void {
  if (canAttachContext()) {
    modeSubtitleEl.textContent = "已连接对话上下文 · 点击「引用」即可挂入下次提问";
  } else {
    modeSubtitleEl.textContent = "全局固定栏 · 可拖动排序、预览与打开文件夹";
  }
}

async function syncModelContext(): Promise<void> {
  if (!canAttachContext()) return;
  const content = Array.from(attachedDocs.values()).map(({ doc, content: text }) => ({
    type: "text" as const,
    text: `Pinned document: ${doc.filename}\nPath: ${doc.path}\n\n\`\`\`markdown\n${text}\n\`\`\``,
    _meta: {
      "com.google.antigravity/ui": {
        label: doc.filename,
      },
    },
  }));
  await app.updateModelContext({ content });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

async function refreshDocs(): Promise<void> {
  const res = await app.callServerTool({ name: "list_pinned_docs", arguments: {} });
  extractStructuredDocs(res);
  render();
}

async function pinPath(rawPath: string): Promise<void> {
  const cleaned = rawPath.trim();
  if (!cleaned) return;
  const res = await app.callServerTool({
    name: "pin_doc",
    arguments: { path: cleaned },
  });
  if (res.isError) {
    const errText = res.content?.find((c) => c.type === "text")?.text || "固定失败";
    showToast(errText, "error");
    return;
  }
  extractStructuredDocs(res);
  pinPathInput.value = "";
  showToast("已固定文档", "success");
  render();
  if (scannerOpen) renderScannerResults();
}

async function unpinPath(docPath: string): Promise<void> {
  const res = await app.callServerTool({
    name: "unpin_doc",
    arguments: { path: docPath },
  });
  extractStructuredDocs(res);
  expandedPreviews.delete(docPath);
  if (attachedDocs.delete(docPath)) {
    await syncModelContext().catch(() => {});
  }
  showToast("已取消固定", "info");
  render();
  if (scannerOpen) renderScannerResults();
}

async function persistOrder(orderedDocs: PinnedDoc[]): Promise<void> {
  const res = await app.callServerTool({
    name: "reorder_pinned_docs",
    arguments: { paths: orderedDocs.map((d) => d.path) },
  });
  extractStructuredDocs(res);
  render();
}

async function revealInLocalFolder(doc: PinnedDoc): Promise<void> {
  const res = await app.callServerTool({
    name: "reveal_in_folder",
    arguments: { path: doc.path },
  });
  if (res.isError) {
    const errText = res.content?.find((c) => c.type === "text")?.text || "打开目录失败";
    showToast(errText, "error");
    return;
  }
  showToast("已在本地文件夹中打开", "success");
}

async function fetchDocText(docPath: string, maxChars = 24000): Promise<string> {
  const res = await app.callServerTool({
    name: "read_doc_content",
    arguments: { path: docPath, maxChars },
  });
  if (res.isError) {
    const msg = res.content?.find((c) => c.type === "text")?.text || "读取失败";
    throw new Error(msg);
  }
  const sc = res.structuredContent as { content?: string } | undefined;
  if (typeof sc?.content === "string") return sc.content;
  const txt = res.content?.find((c) => c.type === "text")?.text;
  return txt ?? "";
}

async function toggleAttachDoc(doc: PinnedDoc): Promise<void> {
  if (!canAttachContext()) {
    showToast("当前视图不支持直接附加，请使用右侧栏打开或复制路径", "error");
    return;
  }
  if (attachedDocs.has(doc.path)) {
    attachedDocs.delete(doc.path);
    await syncModelContext();
    showToast(`已移除引用：${doc.filename}`, "info");
    render();
    return;
  }
  if (!doc.exists) {
    showToast("文件不存在，无法引用", "error");
    return;
  }
  try {
    const content = await fetchDocText(doc.path, 18000);
    attachedDocs.set(doc.path, { doc, content });
    await syncModelContext();
    showToast(`已附加 ${doc.filename} 到下一条消息`, "success");
    render();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "附加失败", "error");
  }
}

async function sendDocNow(doc: PinnedDoc): Promise<void> {
  if (!canSendChatMessage()) {
    showToast("当前视图不支持直接发送消息", "error");
    return;
  }
  try {
    const content = await fetchDocText(doc.path, 18000);
    const res = await app.sendMessage({
      role: "user",
      content: [
        {
          type: "text",
          text: `请参考这份固定文档（${doc.path}）：\n\n\`\`\`markdown\n${content}\n\`\`\``,
        },
      ],
    });
    if (res.isError) {
      showToast("发送消息被宿主拒绝", "error");
    } else {
      showToast(`已将 ${doc.filename} 发送到当前对话`, "success");
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : "发送失败", "error");
  }
}

async function openInSidePane(doc: PinnedDoc): Promise<void> {
  if (!doc.exists) {
    showToast("文件不存在，无法打开", "error");
    return;
  }
  try {
    const result = await (
      app as unknown as {
        request: (
          req: { method: string; params: Record<string, unknown> },
          schema: typeof ToggleAuxResultSchema,
        ) => Promise<{ isError?: boolean }>;
      }
    ).request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: {
          tabType: "fileView",
          uri: toFileUri(doc.path),
        },
      },
      ToggleAuxResultSchema,
    );
    if (result?.isError) {
      showToast("当前区域不支持在右侧预览，请点击卡片「预览」", "info");
    }
  } catch {
    showToast("当前视图不支持打开右侧文件标签，可使用内置「预览」", "info");
  }
}

async function toggleInlinePreview(doc: PinnedDoc): Promise<void> {
  if (expandedPreviews.has(doc.path)) {
    expandedPreviews.delete(doc.path);
    render();
    return;
  }
  try {
    const text = await fetchDocText(doc.path, 30000);
    expandedPreviews.set(doc.path, text);
    render();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "读取预览失败", "error");
  }
}

async function runScan(): Promise<void> {
  const dir = scanDirInput.value.trim() || defaultScanRoot;
  const query = scanQueryInput.value.trim();
  const res = await app.callServerTool({
    name: "scan_markdown_files",
    arguments: { dir, query },
  });
  const sc = res.structuredContent as { dir?: string; files?: ScannedFile[] } | undefined;
  if (sc?.dir) scanDirInput.value = sc.dir;
  scanFiles = Array.isArray(sc?.files) ? sc.files : [];
  renderScannerResults();
}

function renderScannerResults(): void {
  scanResultsEl.textContent = "";
  if (scanFiles.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "未在该目录下找到匹配的 .md / .txt 文件。";
    scanResultsEl.appendChild(empty);
    return;
  }

  const pinnedSet = new Set(docs.map((d) => d.path.toLowerCase()));
  for (const file of scanFiles) {
    const row = document.createElement("div");
    row.className = "scan-row";

    const info = document.createElement("div");
    info.className = "scan-row-info";

    const nameEl = document.createElement("div");
    nameEl.className = "scan-row-name";
    nameEl.textContent = file.filename;

    const relEl = document.createElement("div");
    relEl.className = "scan-row-rel";
    relEl.textContent = `${file.relativePath} · ${formatBytes(file.sizeBytes)}`;

    info.appendChild(nameEl);
    info.appendChild(relEl);

    const isPinned = pinnedSet.has(file.path.toLowerCase());
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isPinned ? "btn btn-attached btn-xs" : "btn btn-secondary btn-xs";
    btn.textContent = isPinned ? "✓ 已固定" : "+ 固定";
    btn.disabled = isPinned;
    btn.addEventListener("click", () => {
      void pinPath(file.path);
    });

    row.appendChild(info);
    row.appendChild(btn);
    scanResultsEl.appendChild(row);
  }
}

function renderAttachedTray(): void {
  if (!canAttachContext() || attachedDocs.size === 0) {
    attachedTrayEl.classList.add("hidden");
    attachedChipsEl.textContent = "";
    return;
  }

  attachedTrayEl.classList.remove("hidden");
  attachedCountEl.textContent = String(attachedDocs.size);
  attachedChipsEl.textContent = "";

  for (const [docPath, { doc }] of attachedDocs.entries()) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const labelSpan = document.createElement("span");
    labelSpan.textContent = doc.filename;
    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "chip-remove";
    rmBtn.textContent = "×";
    rmBtn.title = "移除此文档引用";
    rmBtn.addEventListener("click", () => {
      attachedDocs.delete(docPath);
      void syncModelContext().then(() => render());
    });
    chip.appendChild(labelSpan);
    chip.appendChild(rmBtn);
    attachedChipsEl.appendChild(chip);
  }
}

function updateDragVisuals(): void {
  const cards = Array.from(docsListEl.querySelectorAll<HTMLElement>(".doc-card"));
  cards.forEach((card, idx) => {
    card.classList.remove("is-dragging", "drop-above", "drop-below");
    if (!dragState || !dragState.active) return;
    if (idx === dragState.sourceIndex) {
      card.classList.add("is-dragging");
    } else if (idx === dragState.targetIndex) {
      card.classList.add(dragState.placeAfter ? "drop-below" : "drop-above");
    }
  });
}

function beginHandleDrag(handle: HTMLElement, sourceIndex: number, startEvent: PointerEvent): void {
  startEvent.preventDefault();
  handle.setPointerCapture(startEvent.pointerId);
  dragState = {
    sourceIndex,
    targetIndex: sourceIndex,
    placeAfter: false,
    active: false,
    startY: startEvent.clientY,
  };

  const onMove = (moveEvent: PointerEvent): void => {
    if (!dragState) return;
    if (!dragState.active && Math.abs(moveEvent.clientY - dragState.startY) >= 4) {
      dragState.active = true;
    }
    if (!dragState.active) return;

    const cards = Array.from(docsListEl.querySelectorAll<HTMLElement>(".doc-card"));
    let chosenIdx = dragState.sourceIndex;
    let after = false;

    for (let i = 0; i < cards.length; i++) {
      const rect = cards[i].getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      if (moveEvent.clientY <= mid) {
        chosenIdx = i;
        after = false;
        break;
      }
      chosenIdx = i;
      after = true;
    }

    dragState.targetIndex = chosenIdx;
    dragState.placeAfter = after;
    updateDragVisuals();
  };

  const onEnd = (): void => {
    handle.removeEventListener("pointermove", onMove);
    handle.removeEventListener("pointerup", onEnd);
    handle.removeEventListener("pointercancel", onEnd);

    const state = dragState;
    dragState = null;
    updateDragVisuals();

    if (!state || !state.active) return;

    let insertIndex = state.placeAfter ? state.targetIndex + 1 : state.targetIndex;
    if (insertIndex > state.sourceIndex) {
      insertIndex -= 1;
    }
    if (insertIndex === state.sourceIndex || insertIndex < 0 || insertIndex >= docs.length) {
      return;
    }

    const nextDocs = [...docs];
    const [moved] = nextDocs.splice(state.sourceIndex, 1);
    nextDocs.splice(insertIndex, 0, moved);
    docs = nextDocs;
    render();
    void persistOrder(nextDocs);
  };

  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onEnd);
  handle.addEventListener("pointercancel", onEnd);
}

function renderDocsList(): void {
  docsListEl.textContent = "";

  if (docs.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "还没有固定任何文档。请在上方输入路径，或点击「📂 浏览 .md」一键固定常用文件。";
    docsListEl.appendChild(empty);
    return;
  }

  docs.forEach((doc, index) => {
    const isAttached = attachedDocs.has(doc.path);
    const isPreviewOpen = expandedPreviews.has(doc.path);

    const card = document.createElement("article");
    card.className = `doc-card${isAttached ? " is-attached" : ""}`;
    card.dataset.index = String(index);

    const top = document.createElement("div");
    top.className = "doc-card-top";

    const headLeft = document.createElement("div");
    headLeft.className = "doc-head-left";

    const dragHandle = document.createElement("div");
    dragHandle.className = "drag-handle";
    dragHandle.textContent = "⋮⋮";
    dragHandle.title = "按住上下拖动调整排序";
    dragHandle.setAttribute("role", "button");
    dragHandle.setAttribute("aria-label", `拖动排序 ${doc.filename}`);
    dragHandle.addEventListener("pointerdown", (e) => beginHandleDrag(dragHandle, index, e));

    const titleRow = document.createElement("div");
    titleRow.className = "doc-title-row";

    const titleEl = document.createElement("span");
    titleEl.className = "doc-title";
    titleEl.textContent = doc.filename;
    titleEl.title = doc.path;
    titleRow.appendChild(titleEl);

    if (doc.exists) {
      const sizeBadge = document.createElement("span");
      sizeBadge.className = "badge badge-meta";
      sizeBadge.textContent = formatBytes(doc.sizeBytes);
      titleRow.appendChild(sizeBadge);
    } else {
      const missBadge = document.createElement("span");
      missBadge.className = "badge badge-missing";
      missBadge.textContent = "文件未找到";
      titleRow.appendChild(missBadge);
    }

    if (isAttached) {
      const attBadge = document.createElement("span");
      attBadge.className = "badge badge-attached";
      attBadge.textContent = "已引用";
      titleRow.appendChild(attBadge);
    }

    headLeft.appendChild(dragHandle);
    headLeft.appendChild(titleRow);

    const unpinBtn = document.createElement("button");
    unpinBtn.type = "button";
    unpinBtn.className = "btn btn-danger-ghost btn-xs";
    unpinBtn.textContent = "✕";
    unpinBtn.title = "取消固定";
    unpinBtn.addEventListener("click", () => void unpinPath(doc.path));

    top.appendChild(headLeft);
    top.appendChild(unpinBtn);
    card.appendChild(top);

    const actions = document.createElement("div");
    actions.className = "doc-actions";

    if (canAttachContext()) {
      const attachBtn = document.createElement("button");
      attachBtn.type = "button";
      attachBtn.className = isAttached ? "btn btn-attached btn-xs" : "btn btn-primary btn-xs";
      attachBtn.textContent = isAttached ? "✓ 已引用" : "📎 引用";
      attachBtn.disabled = !doc.exists;
      attachBtn.addEventListener("click", () => void toggleAttachDoc(doc));
      actions.appendChild(attachBtn);
    }

    if (canSendChatMessage()) {
      const sendBtn = document.createElement("button");
      sendBtn.type = "button";
      sendBtn.className = "btn btn-secondary btn-xs";
      sendBtn.textContent = "➤ 发送";
      sendBtn.disabled = !doc.exists;
      sendBtn.title = "立即将文档内容作为消息发送";
      sendBtn.addEventListener("click", () => void sendDocNow(doc));
      actions.appendChild(sendBtn);
    }

    const previewBtn = document.createElement("button");
    previewBtn.type = "button";
    previewBtn.className = "btn btn-secondary btn-xs";
    previewBtn.textContent = isPreviewOpen ? "收起" : "👁 预览";
    previewBtn.disabled = !doc.exists;
    previewBtn.addEventListener("click", () => void toggleInlinePreview(doc));
    actions.appendChild(previewBtn);

    if (canAttachContext()) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn btn-secondary btn-xs";
      openBtn.textContent = "↗ 打开";
      openBtn.disabled = !doc.exists;
      openBtn.title = "在侧边文件视图打开";
      openBtn.addEventListener("click", () => void openInSidePane(doc));
      actions.appendChild(openBtn);
    }

    const folderBtn = document.createElement("button");
    folderBtn.type = "button";
    folderBtn.className = "btn btn-secondary btn-xs";
    folderBtn.textContent = "📁 文件夹";
    folderBtn.title = "在本地文件夹中打开并定位";
    folderBtn.addEventListener("click", () => void revealInLocalFolder(doc));
    actions.appendChild(folderBtn);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-secondary btn-xs";
    copyBtn.textContent = "📋 复制路径";
    copyBtn.addEventListener("click", async () => {
      const ok = await copyText(doc.path);
      showToast(ok ? "已复制路径（可直接在输入框粘贴）" : "复制失败", ok ? "success" : "error");
    });
    actions.appendChild(copyBtn);

    card.appendChild(actions);

    if (isPreviewOpen) {
      const previewBox = document.createElement("div");
      previewBox.className = "preview-box";
      const pre = document.createElement("pre");
      pre.className = "preview-pre";
      pre.textContent = expandedPreviews.get(doc.path) ?? "";
      previewBox.appendChild(pre);
      card.appendChild(previewBox);
    }

    docsListEl.appendChild(card);
  });
}

function render(): void {
  renderAttachedTray();
  renderDocsList();
}

pinFormEl.addEventListener("submit", (e) => {
  e.preventDefault();
  void pinPath(pinPathInput.value);
});

btnClearAttached.addEventListener("click", () => {
  attachedDocs.clear();
  void syncModelContext()
    .then(() => {
      showToast("已清空附加文档", "info");
      render();
    })
    .catch(() => render());
});

btnRefresh.addEventListener("click", () => {
  void refreshDocs().then(() => showToast("已刷新", "info"));
});

btnBrowse.addEventListener("click", () => {
  scannerOpen = !scannerOpen;
  scannerPanelEl.classList.toggle("hidden", !scannerOpen);
  if (scannerOpen) {
    if (!scanDirInput.value.trim()) scanDirInput.value = defaultScanRoot;
    void runScan();
  }
});

btnScanRun.addEventListener("click", () => {
  void runScan();
});

scanQueryInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    void runScan();
  }
});

dropZoneEl.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZoneEl.classList.add("drag-over");
});

dropZoneEl.addEventListener("dragleave", () => {
  dropZoneEl.classList.remove("drag-over");
});

dropZoneEl.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZoneEl.classList.remove("drag-over");
  const uriList = e.dataTransfer?.getData("text/uri-list")?.trim();
  const textPlain = e.dataTransfer?.getData("text/plain")?.trim();
  const candidate = uriList?.split(/\r?\n/).find((l) => l && !l.startsWith("#")) || textPlain;
  if (candidate) {
    pinPathInput.value = candidate;
    void pinPath(candidate);
    return;
  }
  const files = e.dataTransfer?.files;
  if (files && files.length > 0) {
    showToast(
      `浏览器安全限制隐藏了“${files[0].name}”的磁盘绝对路径，请点击「📂 浏览 .md」选择或粘贴路径`,
      "info",
    );
    scannerOpen = true;
    scannerPanelEl.classList.remove("hidden");
    scanQueryInput.value = files[0].name;
    void runScan();
  }
});

app.ontoolinput = () => {
  modeSubtitleEl.textContent = "正在加载固定文档…";
};

app.ontoolresult = (result) => {
  extractStructuredDocs(result);
  render();
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

async function init(): Promise<void> {
  await app.connect();
  hostCaps = app.getHostCapabilities();
  applyThemeContext(app.getHostContext());
  updateSubtitle();
  await refreshDocs();
}

init().catch((err) => {
  modeSubtitleEl.textContent = `连接失败：${err instanceof Error ? err.message : String(err)}`;
});
