# JSONL Viewer

一个用于查看 JSONL/NDJSON 指定行的跨平台桌面工具。第一版支持按钮选择文件、输入 1-based 行号跳转、上一行/下一行、结构化 JSON 折叠展示、原始文本视图、复制原始行和复制 JSON Path。

## 技术栈

- Tauri 2
- React + TypeScript
- Rust 后端流式读取文件

## 本地开发

先安装依赖：

```bash
npm install
```

项目固定使用 Rust 1.88.0；如果本机还没有该工具链，先运行：

```bash
rustup toolchain install 1.88.0
```

启动桌面应用：

```bash
npm run dev
```

运行后端测试：

```bash
cd src-tauri
cargo test
```

## 打包

macOS：

```bash
npm run build
```

Windows：

在 Windows 机器上安装 Node.js、Rust 和 Tauri 所需系统依赖后，在项目根目录执行：

```bash
npm install
npm run build
```

Tauri 会在 `src-tauri/target/release/bundle` 下生成对应平台的安装包。

## 第一版边界

- 只支持 UTF-8 文本。
- 空行计入行号。
- 兼容 LF/CRLF，复制原始行时不包含行尾换行符。
- 不主动统计总行数；只有越界时返回已知总行数。
- 不支持拖拽、最近文件、命令行参数、搜索或状态持久化。
