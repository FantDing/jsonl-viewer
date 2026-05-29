import React, { FormEvent, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ChevronDown,
  ChevronRight,
  Clipboard,
  Copy,
  FileJson,
  FolderOpen,
  ListCollapse,
  ListTree,
  SkipBack,
  SkipForward,
} from "lucide-react";
import "./styles.css";

type JsonNode =
  | { kind: "object"; children: ObjectEntry[] }
  | { kind: "array"; children: JsonNode[] }
  | { kind: "string"; value: string }
  | { kind: "number"; raw: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" };

type ObjectEntry = {
  key: string;
  value: JsonNode;
};

type LinePayload =
  | { kind: "json"; node: JsonNode }
  | { kind: "empty" }
  | { kind: "parseError"; message: string };

type LineResponse = {
  lineNumber: number;
  rawLine: string;
  payload: LinePayload;
};

type ReadError =
  | { kind: "invalidLineNumber" }
  | { kind: "outOfRange"; requestedLine: number; totalLines: number }
  | { kind: "io"; message: string };

type ViewMode = "tree" | "raw";

const DEFAULT_EXPAND_DEPTH = 2;

function App() {
  const [filePath, setFilePath] = useState("");
  const [lineInput, setLineInput] = useState("1");
  const [response, setResponse] = useState<LineResponse | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("请选择 JSONL 文件");
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("tree");
  const [wrapRaw, setWrapRaw] = useState(true);
  const [selectedPath, setSelectedPath] = useState("");
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [expandOverride, setExpandOverride] = useState<"all" | "none" | null>(null);

  const currentNode = response?.payload.kind === "json" ? response.payload.node : null;
  const currentFileName = useMemo(() => filePath.split(/[\\/]/).pop() || "", [filePath]);
  const canJump = Boolean(filePath) && isPositiveInteger(lineInput) && !loading;
  const canGoPrevious = Boolean(response && response.lineNumber > 1 && !loading);
  const canGoNext = Boolean(response && !loading);

  async function chooseFile() {
    const selected = await open({
      multiple: false,
      filters: [
        { name: "JSONL / NDJSON", extensions: ["jsonl", "ndjson"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });

    if (typeof selected !== "string") {
      return;
    }

    setFilePath(selected);
    setLineInput("1");
    await loadLine(selected, 1);
  }

  async function loadLine(path: string, lineNumber: number) {
    if (!Number.isInteger(lineNumber) || lineNumber < 1) {
      setError("请输入从 1 开始的行号");
      return;
    }

    const startedAt = performance.now();
    setLoading(true);
    setError("");
    setSelectedPath("");
    setExpandOverride(null);
    setStatus(`正在读取第 ${lineNumber} 行...`);

    try {
      const result = await invoke<LineResponse>("read_jsonl_line", {
        path,
        lineNumber,
      });
      setResponse(result);
      setLineInput(String(result.lineNumber));
      setViewMode(result.payload.kind === "json" ? "tree" : "raw");
      setExpandedPaths(defaultExpandedPaths(result.payload));
      setStatus(`读取完成 · ${Math.round(performance.now() - startedAt)}ms`);
    } catch (caught) {
      const readError = caught as ReadError;
      setResponse(null);
      setError(formatReadError(readError));
      setStatus("读取失败");
    } finally {
      setLoading(false);
    }
  }

  function submitLine(event: FormEvent) {
    event.preventDefault();
    if (canJump) {
      void loadLine(filePath, Number(lineInput));
    }
  }

  function goTo(delta: number) {
    if (!response || loading) {
      return;
    }
    void loadLine(filePath, response.lineNumber + delta);
  }

  async function copyRawLine() {
    if (!response) {
      return;
    }
    await navigator.clipboard.writeText(response.rawLine);
    setStatus("已复制原始行");
  }

  async function copySelectedPath() {
    if (!selectedPath) {
      return;
    }
    await navigator.clipboard.writeText(selectedPath);
    setStatus("已复制 JSON Path");
  }

  function expandAll() {
    if (!currentNode) {
      return;
    }
    setExpandedPaths(allExpandablePaths(currentNode));
    setExpandOverride("all");
  }

  function collapseAll() {
    setExpandedPaths(new Set());
    setExpandOverride("none");
  }

  function togglePath(path: string) {
    setExpandedPaths((previous) => {
      const next = new Set(previous);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
    setExpandOverride(null);
  }

  return (
    <main className="app-shell">
      <header className="toolbar">
        <button className="primary-button" onClick={chooseFile} disabled={loading}>
          <FolderOpen size={17} />
          选择 JSONL 文件
        </button>
        <div className="file-summary" title={filePath || "未选择文件"}>
          <FileJson size={17} />
          <span>{currentFileName || "未选择文件"}</span>
        </div>
        <form className="line-form" onSubmit={submitLine}>
          <label htmlFor="line-input">行号</label>
          <input
            id="line-input"
            inputMode="numeric"
            pattern="[0-9]*"
            value={lineInput}
            onChange={(event) => setLineInput(event.target.value)}
            disabled={!filePath || loading}
          />
          <button type="submit" disabled={!canJump}>
            跳转
          </button>
        </form>
        <button className="icon-text-button" onClick={() => goTo(-1)} disabled={!canGoPrevious}>
          <SkipBack size={16} />
          上一行
        </button>
        <button className="icon-text-button" onClick={() => goTo(1)} disabled={!canGoNext}>
          <SkipForward size={16} />
          下一行
        </button>
      </header>

      <section className="subtoolbar">
        <div className="tabs" role="tablist">
          <button
            className={viewMode === "tree" ? "active" : ""}
            onClick={() => setViewMode("tree")}
            disabled={!currentNode}
          >
            结构视图
          </button>
          <button
            className={viewMode === "raw" ? "active" : ""}
            onClick={() => setViewMode("raw")}
            disabled={!response}
          >
            原始文本
          </button>
        </div>
        <button onClick={expandAll} disabled={!currentNode || viewMode !== "tree"}>
          <ListTree size={16} />
          全部展开
        </button>
        <button onClick={collapseAll} disabled={!currentNode || viewMode !== "tree"}>
          <ListCollapse size={16} />
          全部折叠
        </button>
        <button onClick={copyRawLine} disabled={!response}>
          <Copy size={16} />
          复制原始行
        </button>
        <button onClick={copySelectedPath} disabled={!selectedPath || viewMode !== "tree"}>
          <Clipboard size={16} />
          复制 JSON Path
        </button>
        <label className="wrap-toggle">
          <input
            type="checkbox"
            checked={wrapRaw}
            onChange={(event) => setWrapRaw(event.target.checked)}
            disabled={viewMode !== "raw"}
          />
          自动换行
        </label>
      </section>

      <section className="viewer" aria-busy={loading}>
        {loading ? <div className="empty-state">正在读取...</div> : null}
        {!loading && error ? <div className="error-state">{error}</div> : null}
        {!loading && !error && !response ? (
          <div className="empty-state">选择文件后会自动显示第 1 行</div>
        ) : null}
        {!loading && !error && response && viewMode === "raw" ? (
          <RawView
            payload={response.payload}
            rawLine={response.rawLine}
            wrapRaw={wrapRaw}
          />
        ) : null}
        {!loading && !error && currentNode && viewMode === "tree" ? (
          <JsonTree
            node={currentNode}
            path="$"
            label=""
            depth={0}
            expandedPaths={expandedPaths}
            expandOverride={expandOverride}
            selectedPath={selectedPath}
            onToggle={togglePath}
            onSelect={setSelectedPath}
          />
        ) : null}
      </section>

      <footer className="statusbar">
        <span>{response ? `第 ${response.lineNumber} 行` : "未加载行"}</span>
        <span>{status}</span>
        {selectedPath ? <span>选中：{selectedPath}</span> : null}
      </footer>
    </main>
  );
}

function RawView({
  payload,
  rawLine,
  wrapRaw,
}: {
  payload: LinePayload;
  rawLine: string;
  wrapRaw: boolean;
}) {
  if (payload.kind === "empty") {
    return <div className="empty-state">该行为空</div>;
  }

  return (
    <div className="raw-panel">
      {payload.kind === "parseError" ? (
        <div className="parse-error">解析失败：{payload.message}</div>
      ) : null}
      <pre className={wrapRaw ? "raw-text wrap" : "raw-text"}>{rawLine}</pre>
    </div>
  );
}

function JsonTree({
  node,
  path,
  label,
  depth,
  expandedPaths,
  expandOverride,
  selectedPath,
  onToggle,
  onSelect,
}: {
  node: JsonNode;
  path: string;
  label: string;
  depth: number;
  expandedPaths: Set<string>;
  expandOverride: "all" | "none" | null;
  selectedPath: string;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}) {
  const expandable = node.kind === "object" || node.kind === "array";
  const expanded =
    expandable &&
    (expandOverride === "all" || (expandOverride !== "none" && expandedPaths.has(path)));
  const selected = selectedPath === path;
  const summary = summarizeNode(node);

  return (
    <div className="tree-node">
      <div
        className={selected ? "node-line selected" : "node-line"}
        style={{ paddingLeft: `${depth * 18 + 10}px` }}
        onClick={() => onSelect(path)}
      >
        {expandable ? (
          <button
            className="chevron-button"
            aria-label={expanded ? "折叠" : "展开"}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(path);
            }}
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
        ) : (
          <span className="chevron-placeholder" />
        )}
        {label ? <span className="node-label">{label}</span> : null}
        {label ? <span className="colon">:</span> : null}
        <NodeSummary node={node} summary={summary} />
      </div>
      {expanded ? (
        <div>
          {node.kind === "object"
            ? node.children.map((entry) => (
                <JsonTree
                  key={`${path}.${entry.key}`}
                  node={entry.value}
                  path={joinObjectPath(path, entry.key)}
                  label={entry.key}
                  depth={depth + 1}
                  expandedPaths={expandedPaths}
                  expandOverride={expandOverride}
                  selectedPath={selectedPath}
                  onToggle={onToggle}
                  onSelect={onSelect}
                />
              ))
            : node.kind === "array"
              ? node.children.map((child, index) => (
                  <JsonTree
                    key={`${path}[${index}]`}
                    node={child}
                    path={`${path}[${index}]`}
                    label={`[${index}]`}
                    depth={depth + 1}
                    expandedPaths={expandedPaths}
                    expandOverride={expandOverride}
                    selectedPath={selectedPath}
                    onToggle={onToggle}
                    onSelect={onSelect}
                  />
                ))
              : null}
        </div>
      ) : null}
    </div>
  );
}

function NodeSummary({ node, summary }: { node: JsonNode; summary: string }) {
  switch (node.kind) {
    case "string":
      return <span className="value string">"{node.value}"</span>;
    case "number":
      return <span className="value number">{node.raw}</span>;
    case "boolean":
      return <span className="value boolean">{String(node.value)}</span>;
    case "null":
      return <span className="value null">null</span>;
    default:
      return <span className="summary">{summary}</span>;
  }
}

function summarizeNode(node: JsonNode) {
  if (node.kind === "object") {
    return `Object(${node.children.length})`;
  }
  if (node.kind === "array") {
    return `Array(${node.children.length})`;
  }
  return "";
}

function defaultExpandedPaths(payload: LinePayload) {
  if (payload.kind !== "json") {
    return new Set<string>();
  }

  const paths = new Set<string>();
  collectExpandedPaths(payload.node, "$", 0, DEFAULT_EXPAND_DEPTH, paths);
  return paths;
}

function collectExpandedPaths(
  node: JsonNode,
  path: string,
  depth: number,
  maxDepth: number,
  paths: Set<string>,
) {
  if ((node.kind !== "object" && node.kind !== "array") || depth >= maxDepth) {
    return;
  }

  paths.add(path);
  if (node.kind === "object") {
    node.children.forEach((entry) =>
      collectExpandedPaths(entry.value, joinObjectPath(path, entry.key), depth + 1, maxDepth, paths),
    );
  } else {
    node.children.forEach((child, index) =>
      collectExpandedPaths(child, `${path}[${index}]`, depth + 1, maxDepth, paths),
    );
  }
}

function allExpandablePaths(node: JsonNode) {
  const paths = new Set<string>();
  collectExpandedPaths(node, "$", 0, Number.POSITIVE_INFINITY, paths);
  return paths;
}

function joinObjectPath(base: string, key: string) {
  return canUseDotPath(key) ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`;
}

function canUseDotPath(key: string) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key);
}

function isPositiveInteger(value: string) {
  return /^[1-9]\d*$/.test(value);
}

function formatReadError(error: ReadError) {
  if (error.kind === "invalidLineNumber") {
    return "请输入从 1 开始的行号";
  }
  if (error.kind === "outOfRange") {
    if (error.totalLines === 0) {
      return "文件为空";
    }
    return `已到文件末尾，文件只有 ${error.totalLines} 行`;
  }
  if (error.kind === "io") {
    return error.message;
  }
  return "读取失败";
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
