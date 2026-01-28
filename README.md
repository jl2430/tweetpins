# TweetPins — X(Twitter) 书签提取器 + 查看器

使用 Playwright 连接已登录的 Chrome（CDP），拦截 X 的 Bookmarks GraphQL 响应来提取书签/推文数据，落盘到 NeDB（`data/*.db`），并提供 Fastify API + React Web UI 进行浏览/搜索/排序。

## 功能特性

- ✅ GraphQL 拦截提取（不依赖 DOM 结构）
- ✅ 自动提取引用推文（Quote chain）与必要的关联推文
- ✅ 回复链父推文补全（Layer 2：TweetDetail）
- ✅ 支持断点续跑（`data/progress.json`）
- ✅ 书签顺序稳定：保存并使用 timeline `sortIndex` 排序（对应 X 的书签时间线顺序）
- ✅ 内置查看器：Fastify API（`api/`）+ React UI（`web/`）

## 安装步骤

### 1. 安装依赖

```bash
npm install
```

### 2. 启动Chrome调试模式

**macOS:**
```bash
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 \
  --user-data-dir="/tmp/chrome-debug"
```

**Windows:**
```cmd
chrome.exe --remote-debugging-port=9222 --user-data-dir="C:\temp\chrome-debug"
```

**Linux:**
```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="/tmp/chrome-debug"
```

### 3. 登录X账号

在打开的 Chrome 浏览器中登录你的 X(Twitter) 账号，并能正常访问 `https://x.com/i/bookmarks`。

### 4. 运行程序

```bash
npm run extract
```

全量抓取（不限制数量）：
```bash
npm run extract -- --all
```

限制抓取数量：
```bash
npm run extract -- --limit 200
```

或者开发模式:
```bash
npm run dev
```

### 5. 启动查看器（可选）

```bash
# 同时启动 API + Web
npm run dev:all
```

访问：
- Web: `http://localhost:5173`
- API: `http://localhost:3001`

## 输出数据

程序运行后,数据将保存在以下位置:

- `data/tweets.db` - 所有提取的推文
- `data/bookmarks.db` - 书签索引
- `data/progress.json` - 断点续跑进度（可删除以全量重跑）
- `data/raw/` - 可选的原始 GraphQL 响应（调试用，是否保存见配置）
- `logs/combined.log` - 完整日志
- `logs/error.log` - 错误日志

## 查看数据

### 方法1: 直接查看文件

```bash
cat data/tweets.db
```

### 方法2: 使用Node.js查询

```bash
node -e "const Datastore = require('nedb-promises'); const db = Datastore.create('./data/tweets.db'); db.find({}).then(docs => console.log(JSON.stringify(docs, null, 2)));"
```

## 项目结构

```
tweetpins/
├── src/                             # Playwright 提取器
│   ├── index.ts                     # 提取器入口（Layer 1/2）
│   ├── config/config.ts             # 配置
│   ├── browser/                     # CDP 连接与页面管理
│   ├── interceptors/                # GraphQL 拦截器（Bookmarks/TweetDetail）
│   ├── parsers/                     # GraphQL -> Tweet/Bookmark 解析
│   ├── queues/                      # 父推文待抓队列
│   ├── storage/                     # NeDB 存储
│   ├── utils/                       # 日志/进度等工具
│   └── types/                       # 类型定义
├── api/                             # Fastify API（读取 data/*.db）
├── web/                             # React UI（调用 API）
├── shared/                          # 共享类型
├── extension/                       # Chrome 扩展（替代 Playwright）
│   ├── manifest.json                # Manifest V3
│   ├── src/background.ts            # Service Worker + XHR 拦截
│   └── dist/                        # 编译输出（加载到 Chrome）
├── extension-api/                   # 扩展专用 API（port 3002）
│   ├── src/index.ts                 # Fastify 入口
│   ├── src/routes/                  # 路由（ingest, bookmarks, stats）
│   └── src/services/database.ts     # NeDB 服务
├── extension-data/                  # 扩展数据目录
│   ├── tweets.db
│   └── bookmarks.db
├── data/                            # Playwright 提取器数据（不要提交）
├── logs/                            # 运行时日志（不要提交）
└── dist/                            # 编译输出（不要提交）
```

---

## 方案二：Chrome 扩展提取（推荐）

除了 Playwright 方案，还提供 Chrome 扩展方案，无需启动调试模式 Chrome，直接在浏览器中拦截 GraphQL 响应。

### 架构

```
Chrome 扩展 (x.com/i/bookmarks)
      │
      │ HTTP POST
      ▼
extension-api/ (port 3002) ──► extension-data/*.db (NeDB)
      │
      │ HTTP GET
      ▼
web/ (port 5173, 配置指向 3002)
```

### 使用步骤

#### 1. 编译扩展

```bash
cd extension
npm install
npm run build
```

#### 2. 加载扩展到 Chrome

1. 打开 `chrome://extensions/`
2. 开启「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `extension/dist` 目录

#### 3. 启动后端 API

```bash
cd extension-api
npm install
npm run build
npm start
# 或开发模式: npm run dev
```

API 运行在 `http://localhost:3002`

#### 4. 提取书签

1. 登录 X (Twitter)
2. 访问 `https://x.com/i/bookmarks`
3. 滚动页面，扩展会自动拦截并发送数据到本地 API
4. 查看扩展 popup 了解提取进度

#### 5. 启动前端查看

```bash
cd web
VITE_API_BASE_URL=http://localhost:3002/api npm run dev
```

访问 `http://localhost:5173` 查看提取的书签。

### 扩展配置

在 `extension/src/background.ts` 中可调整：

- `maxTweets`: 最大提取数量（0 = 无限制，默认 100 用于测试）
- `API_BASE_URL`: 后端地址（默认 `http://localhost:3002`）

### 持久运行后端

推荐使用 pm2 管理后端进程：

```bash
npm install -g pm2
cd extension-api
pm2 start dist/index.js --name extension-api
pm2 save
```

## 配置说明

在`src/config/config.ts`中可以调整以下参数:

- `scraping.limit`: 处理书签数量（默认 100，设置为 0 表示全量）
- `scraping.requestDelay`: 请求延迟范围
- `scraping.maxQuoteDepth`: 引用深度(默认3)
- `scraping.maxThreadDepth`: 线程深度(默认5)

## 关于“收藏时间 / 顺序”

X 的 Bookmarks 时间线响应里包含 `entry.sortIndex`（字符串数字）。本项目会将其保存为 `Bookmark.sortIndex`，并在 API 的 `sortBy=bookmarkedAt` 时优先使用它排序，从而与 X 的书签顺序一致。

注意：目前 GraphQL 响应中没有稳定可用的“真实收藏时间戳”，因此 `Bookmark.bookmarkedAt` 更接近“本次采集时间/旧数据保留值”，UI 上显示的 `Bookmarked ...` 仅用于参考，顺序以 `sortIndex` 为准。

## 常见问题

### 1. 连接浏览器失败

**错误**: `无法连接到Chrome`

**解决**: 确保Chrome已启动调试模式,端口为9222

### 2. 找不到推文元素

**错误**: `Timeout waiting for selector`

**解决**:
- 确保已登录X账号
- 检查网络连接
- 可能需要先访问书签页面

### 3. 提取失败

**错误**: 某些推文提取失败

**解决**:
- 推文可能被删除或限制访问
- 检查logs/error.log查看详细错误

## 许可证

MIT
