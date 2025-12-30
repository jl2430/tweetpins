# X Bookmark Extractor Extension (MV3)

基于 `BROWSER_EXTENSION_PLAN.md` 的 MVP（Phase 1）：在已登录 X 的浏览器会话内，通过复用 GraphQL 请求模板 + cursor 分页抓取 `https://x.com/i/bookmarks` 全量书签，并将结果落到扩展侧 IndexedDB，支持导出 NDJSON。

## 开发 / 构建

```bash
cd extension
npm run build
```

构建产物输出到 `extension/dist/`（请勿提交）。

## 安装到 Chrome / Edge（本地加载）

1. 打开扩展管理页：`chrome://extensions`（Edge: `edge://extensions`）
2. 打开「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择本仓库的 `extension/` 目录

## 使用

1. 确保浏览器已登录 X
2. 打开 `https://x.com/i/bookmarks`（保持标签页打开）
3. 点击扩展图标，在 Popup 里点「Start」
4. 抓取完成后点「Export tweets.ndjson / bookmarks.ndjson」

## 目录结构

- `extension/manifest.json`: MV3 配置
- `extension/src/pageScript.ts`: 页面上下文（MAIN world）hook `fetch` + cursor 分页主循环
- `extension/src/contentScript.ts`: bridge（window.postMessage <-> chrome.runtime）
- `extension/src/background.ts`: IndexedDB 落盘、状态汇总、导出下载
- `extension/src/popup.ts`: Popup UI 逻辑

