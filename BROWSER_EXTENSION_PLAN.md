# TweetPins 浏览器插件方案：X Bookmarks 全量抓取（Cursor 分页）

本文档描述一个**不依赖 Playwright/外部浏览器进程**的方案：通过 Chrome/Edge 浏览器扩展在已登录的 X（Twitter）会话内，全量抓取书签时间线，并可选补全父推文（回复链）。核心思路是**复用页面里的 GraphQL 请求模板 + cursor 分页**，实现稳定、可断点续跑的抓取。

---

## 1. 目标与范围

### 1.1 目标
- 在用户已登录的浏览器里抓取 `https://x.com/i/bookmarks` 全量书签
- 尽量不依赖 DOM 结构，不要求可视滚动
- 支持断点续跑、去重、防止无限循环
- 支持导出（NDJSON/JSON），与当前项目的数据结构兼容
- 可选：补齐回复推文的父推文（类似当前 extractor 的 Phase 2）

### 1.2 非目标（可后续迭代）
- 自动处理验证码/风控（只能提示用户手动通过）
- 多账号、多 profile 的自动管理
- 跨设备同步抓取（可通过导出/本地 API 实现）

---

## 2. 与现有 Playwright 方案的对应关系

当前 extractor 逻辑分两层（Phase）：
- **Phase 1：Bookmarks 时间线**：拦截 Bookmarks GraphQL 响应，解析主推文/引用推文/Bottom cursor，持续分页。
- **Phase 2：父推文补全**：对 reply 的 `replyToId` 进入推文详情页，拦截 TweetDetail GraphQL 解析父推文。

插件方案可以做到同样的分层：
- Phase 1：在书签页内 hook `fetch/XHR` 获取 Bookmarks 响应，并用 cursor 主动拉取下一页。
- Phase 2：在任意页面（甚至同一个书签页）主动请求 TweetDetail GraphQL（或访问 `https://x.com/i/status/{id}` 触发请求）并解析。

---

## 3. 核心难点与克服策略（建议采用的组合）

### 3.1 获取响应体（response body）困难
**难点：** MV3 下 `webRequest`/`declarativeNetRequest` 通常拿不到响应体。

**推荐解决方案：页面上下文 hook `fetch`/`XMLHttpRequest`**
- 在页面注入脚本（page script），重写 `window.fetch`（以及可选 XHR），对命中 Bookmarks/TweetDetail 的请求 `response.clone().json()` 读取 body。
- 通过 `window.postMessage` 把“请求信息 + 响应 JSON”传给 content script，再转给 background/service worker 做存储与调度。

**备选：`chrome.debugger` + CDP**
- 可以拿到响应体（Network.getResponseBody），但需要 `debugger` 权限且用户确认，体验更重；除非 hook 方案无法覆盖，否则不推荐。

### 3.2 认证与请求头（cookie/CSRF/authorization）
**难点：**
- cookie 多为 httpOnly，扩展后台无法直接读；直接在后台发请求可能缺登录态。
- X 的 GraphQL 请求通常需要 `authorization`、`x-csrf-token`、一堆 `x-*` 头。

**推荐解决方案：所有分页请求都在页面上下文发出**
- 在书签页注入的 page script 中执行 `fetch(url, { credentials: 'include', headers })`。
- cookie 由浏览器自动附带，无需读取 httpOnly cookie。
- headers 也不手写：从“真实的 Bookmarks 请求”抓一份模板头，后续只保留允许设置且必要的字段（建议：`authorization` + `x-*`）。

### 3.3 GraphQL URL/参数易变（hash/features/variables）
**难点：** GraphQL endpoint 里含 hash、features、fieldToggles、variables，手写极易失效。

**推荐解决方案：复用请求模板，只微调 cursor**
- 捕获到第一次真实 Bookmarks 请求后，把“完整 URL + method +（如有）body + headers”作为模板。
- 翻页时仅修改 `variables.cursor`（GET：URLSearchParams；POST：JSON body）。

### 3.4 MV3 Service Worker 会休眠（长任务不稳定）
**难点：** 后台 SW 空闲会被挂起，导致长循环中断。

**推荐解决方案：主循环在页面（书签标签）内跑**
- 把分页循环/拉取逻辑放到 page script 中，只要书签标签页存活就能持续。
- background 只负责：存储、导出、UI 控制、状态汇总。

**可选增强：Offscreen document**
- 复杂度更高，通常只有当你必须在后台长期运行时才需要。

---

## 4. 总体架构

### 4.1 组件划分
- **Page Script（注入到页面上下文）**
  - hook `fetch`/`XHR`，捕获 GraphQL 请求/响应体
  - 保持抓取循环：cursor 翻页、速率限制、停机条件
  - 通过 `window.postMessage` 向 Content Script 发送事件

- **Content Script（运行在扩展隔离世界）**
  - 接收 `window.postMessage` 事件
  - 转发到 background：`chrome.runtime.sendMessage`
  - 接收 background 命令（start/stop/export/status）

- **Background Service Worker**
  - 持久化（IndexedDB/Storage）与断点续跑状态
  - 去重、任务队列（父推文队列等）
  - 导出（NDJSON/JSON）与下载
  - UI/通知（popup/options）

- **Popup/Options UI（可选）**
  - 展示进度、开始/暂停、导出按钮
  - 配置抓取参数（延迟、最大重试、是否抓父推）

### 4.2 通信链路
`page script -> window.postMessage -> content script -> chrome.runtime.sendMessage -> background`

---

## 5. Phase 1：Bookmarks 全量抓取（Cursor 分页）

### 5.1 捕获 Bookmarks 请求模板
在 page script 的 `fetch` hook 里：
1. 过滤目标请求（示例：URL 包含 `/i/api/graphql/` 且 operationName 包含 `Bookmarks`）。
2. 记录模板：
   - `method`（GET/POST）
   - `url`
   - `headers`（仅保留 `authorization` + `x-*`，避免敏感/不可设置头）
   - `body`（若为 POST）
3. 从响应 JSON 中解析：
   - 推文 entries（主推文、引用推文）
   - Bottom cursor（下一页 cursor）

> 备注：你可以像当前 extractor 一样，从响应中拿 `entry.sortIndex`，用于保持书签顺序稳定。

### 5.2 Cursor 翻页请求
当捕获到请求模板和 Bottom cursor 之后，page script 可以主动拉取下一页：

1. 从模板 URL（或 body）解析出 `variables` JSON
2. 设置 `variables.cursor = lastCursor`
3. 重新组装 URL（GET）或 body（POST）
4. 在页面上下文调用：
   - `fetch(nextUrl, { method, headers: safeHeaders, credentials: 'include', body })`
   - 读取 `res.text()`/`res.json()`（建议 text 再 parse，避免一些边界）

**关键点：只“微改 cursor”，其余参数原样复用。**

伪代码示例（GET 模式）：

```ts
function buildNextUrl(templateUrl: string, cursor: string): string {
  const url = new URL(templateUrl);
  const variables = JSON.parse(url.searchParams.get('variables') || '{}');
  variables.cursor = cursor;
  url.searchParams.set('variables', JSON.stringify(variables));
  return url.toString();
}

async function requestNextPage(state) {
  const nextUrl = buildNextUrl(state.template.url, state.cursor);
  const res = await fetch(nextUrl, {
    headers: state.template.headers,
    credentials: 'include',
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}
```

### 5.3 “到最后一页”的判定策略（比滚动更可靠）
严格意义上你无法“证明”全量（时间线会动态变化），但可以对“当前抓取会话所能追到的最老端”做高置信判定：

1. **终止指令（优先）**
   - 如果响应 instructions 出现 `TimelineTerminateTimeline`（direction=Bottom）或类似结束标记，可直接判定到末尾。
   - 需要在解析层把 instruction `type` 保留下来（你当前 TS 类型里 `TimelineInstruction.type` 已有）。

2. **cursor 不再变化 + 无新增数据（推荐双条件）**
   - 连续 N 次（例如 3~5 次）请求：
     - Bottom cursor 缺失或与上次完全相同
     - 去重后新增 tweetId 数量为 0
   - 则可认为“到末尾或被卡住”。后续可进一步区分卡住原因（限流/验证/网络错误）。

3. **网络层无新 Bookmarks 响应**
   - 主动请求下一页后，在超时窗口内仍未捕获到任何 Bookmarks 响应体，也可认为“卡住”。

> 不建议用 `scrollHeight`/DOM 元素做最终判定：X 的虚拟列表和风控页面会让“看似到底”但其实未完成。

### 5.4 去重与顺序
建议同时使用两种去重：
- **tweetId 去重**：`seenTweetIds`（内存）+ 持久化集合（IndexedDB）
- **cursor 去重**：`attemptedCursors`（避免同一 cursor 无限重试）

顺序建议：
- 保存 `entry.sortIndex` 作为稳定排序键（与你现有 extractor 一致）。
- 导出时按 `sortIndex` 从大到小（或按你既有 API 的逻辑）保证与书签时间线一致。

### 5.5 速率限制与退避（避免被风控）
建议策略：
- 默认每页请求间隔随机 2~5 秒（可配置）。
- 发现 429/503/GraphQL errors：
  - 指数退避（例如 5s, 10s, 20s, 40s…，上限 5min）
  - 提示用户把书签页切到前台，必要时手动通过验证
- 捕获到“验证/登录失效页面”的 HTML 特征时暂停并提示。

### 5.6 数据写入策略（边抓边存）
不要“滚完再存”。推荐：
- 每个 batch/每页解析完立即写入 IndexedDB（tweet 表 + bookmark 表）
- 同步更新 progress：`lastCursor`、`seenTweetIds` 计数、时间戳
- 这样哪怕浏览器崩溃/标签页关闭也能断点续跑

---

## 6. Phase 2：父推文补全（可选）

### 6.1 为什么需要 Phase 2
Bookmarks 时间线响应里通常能拿到书签推文本身，但对“回复推文”：
- 需要补齐 `replyToId` 对应的父推文内容，才能在 UI 中完整展示上下文

### 6.2 父推队列的生成
在解析每条书签推文时：
- 若 `in_reply_to_status_id_str`（或对应字段）存在，入队 `parentId = replyToId`
- 记录 childTweetId 以便回填关系

建议持久化结构：
- `parentQueue`：`parentId -> { status: pending|fetched|failed, childTweetIds[] }`

### 6.3 父推抓取方式（两种）
**方式 A：导航到推文页触发 TweetDetail（实现简单但会打扰标签页）**
- 打开/切换到一个“工作标签页”，访问 `https://x.com/i/status/{parentId}`
- hook `fetch` 捕获 `TweetDetail` 响应
- 解析并保存父推文

**方式 B：直接复用 TweetDetail 请求模板（更像 Phase 1，不必导航）**
- 在你捕获到任意一次 TweetDetail 请求后，也可以建立“TweetDetail 模板”
- 通过替换 `variables.tweetId`（或 rest_id）批量请求
- 优点：不需要频繁跳转页面；缺点：TweetDetail 的模板获取可能不如 Bookmarks 稳定（取决于 X 当前实现）

建议优先实现 A，验证稳定后再迭代到 B。

### 6.4 失败与重试
常见失败：
- Tweet 删除/不可见/账号私密：标记 `failed` 并记录原因
- 触发风控/验证：暂停队列并提示用户处理
- 网络超时：重试（有限次数 + 退避）

---

## 7. 解析与数据结构（与本项目对齐）

### 7.1 复用解析逻辑
建议把当前仓库的解析逻辑抽成可复用模块（后续做代码复用时再做）：
- Bookmarks：`parseBookmarksResponse` / `extractAllTweetsFromBookmarks`（当前在 `src/parsers/graphqlParser.ts`）
- TweetDetail：`parseTweetDetailResponse`

插件里可以：
- 直接移植同一套解析代码（TS 编译进扩展 bundle）
- 或只提取最小字段（tweetId、text、author、createdAt、relationships、sortIndex），后续再增强

### 7.2 存储表建议（IndexedDB）
建议至少三张表：
- `tweets`：key=`tweetId`，value=Tweet（按你的 `src/types`）
- `bookmarks`：key=`tweetId`（或 bookmarkId），value=Bookmark（含 `sortIndex`、relatedTweetIds、状态）
- `progress`：单记录（`lastCursor`、phase、计数、时间戳、队列快照）

数据量大时不要用 `chrome.storage.local` 存正文（容量/性能不足），仅用于少量配置与 quick status。

---

## 8. 导出（Export）

### 8.1 推荐格式：NDJSON（可流式）
原因：
- 每行一个 JSON 对象，适合大数据量导出与增量写入
- 不需要一次性把所有对象放进内存

建议导出文件：
- `tweets.ndjson`
- `bookmarks.ndjson`
- `progress.json`（可选，方便续跑）

### 8.2 Chrome 下载实现要点
- 在 background 中从 IndexedDB 分批读取（分页游标/offset）
- 分块拼接字符串（例如每 500~2000 条）生成 Blob
- 用 `chrome.downloads.download({ url: URL.createObjectURL(blob), filename })`

---

## 9. 扩展 Manifest（MV3）与权限建议

### 9.1 关键权限
- `host_permissions`：`https://x.com/*`（可选加 `https://twitter.com/*`）
- `permissions`：
  - `storage`（保存配置/轻量状态）
  - `downloads`（导出）
  - `scripting`（注入 page script）
  - `tabs`（可选：查找/打开书签页标签）
  - `notifications`（可选：结束提醒）

不建议默认要：
- `debugger`（除非你走 CDP 方案）

### 9.2 content_scripts 与注入方式
推荐：
- `content_scripts` 只做桥接与控制（隔离世界）
- 真正 hook `fetch` 的脚本通过 `chrome.scripting.executeScript({ world: 'MAIN' })` 注入到页面主世界

---

## 10. 运行时与用户操作约束

### 10.1 必须满足
- 用户浏览器已登录 X
- 抓取时建议保持书签标签页打开（至少在 Phase 1 主循环期间）

### 10.2 风控/验证处理
当检测到：
- 429/403 增多
- 响应出现 GraphQL errors（例如“needs login/verification”）
- 页面 HTML 出现验证文案

插件应：
- 暂停抓取
- 在 popup/options 给出明确提示：请切到书签页完成验证后继续

---

## 11. 推荐的实现步骤（里程碑）

### M1：最小可用（Phase 1 + 导出）
1. 注入 hook fetch，捕获 Bookmarks 响应 JSON
2. 提取 tweetId + sortIndex + cursor（最小字段）
3. IndexedDB 落盘 + progress（lastCursor）
4. cursor 翻页循环（限速 + stop 条件）
5. 导出 bookmarks/tweets（NDJSON）

### M2：增强（引用推文/更多字段）
1. 复用你现有 GraphQL parser，拿到完整 Tweet/Bookmark 结构
2. 增强去重与稳定排序

### M3：Phase 2 父推补全
1. 从 reply 生成 parentQueue
2. 父推抓取与回写
3. 导出/展示状态与失败原因

---

## 12. 安全与隐私注意事项
- 不要在日志/导出中包含 `authorization`、`x-csrf-token`、cookie 等敏感信息
- 建议默认“仅本地存储 + 本地导出”
- 如要对接本地 API（例如发送到 `localhost`），明确提示用户并提供开关
