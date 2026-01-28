# TweetPins Web 前端使用指南

TweetPins 是一个现代化的 Twitter 书签查看器，提供美观的界面来浏览、搜索和查看提取的书签。

## 🚀 快速开始

### 1. 启动完整开发环境

在项目根目录运行：

```bash
# 同时启动 API 服务器和 Web 前端
npm run dev:all
```

这会启动：
- **API 服务器**: http://localhost:3001
- **Web 前端**: http://localhost:5173

### 2. 单独启动服务

如果需要分别启动：

```bash
# 只启动 API 服务器
npm run dev:api

# 只启动 Web 前端
npm run dev:web

# 运行书签提取器
npm run extract
```

> 主页默认排序已改为 **倒序**（`sortBy=bookmarkedAt&sortOrder=desc`）。

## 📁 项目结构

```
tweetpins/
├── api/                    # REST API 服务器 (Fastify)
│   ├── src/
│   │   ├── index.ts       # 服务器入口
│   │   ├── routes/        # API 路由
│   │   └── services/      # 数据库服务
│   └── package.json
│
├── web/                    # React 前端
│   ├── src/
│   │   ├── pages/         # 页面组件
│   │   ├── components/    # UI 组件
│   │   ├── hooks/         # 自定义 Hooks
│   │   ├── services/      # API 客户端
│   │   └── lib/           # 工具函数
│   └── package.json
│
├── shared/                 # 共享类型定义
│   └── src/types.ts
│
└── data/                   # 数据库文件
    ├── tweets.db
    └── bookmarks.db
```

## 🎨 功能特性

### ✅ 已实现 (MVP)

- **书签列表页** (`/`)
  - 卡片式展示所有书签
  - 实时搜索（防抖处理）
  - 支持排序：收藏顺序/发布时间 + 正序/倒序
  - 显示作者信息、推文内容、媒体缩略图
  - 互动数据（点赞、转发、回复、浏览量）

- **书签详情页** (`/bookmarks/:id`)
  - 完整推文内容
  - 引用推文链（嵌套显示）
  - 对话线程（时间线样式）
  - 媒体展示

- **统计概览** (Header)
  - 总书签数
  - 总推文数
  - 实时更新

- **响应式设计**
  - 移动端、平板、桌面全适配
  - Tailwind CSS + shadcn/ui

## 🛠 技术栈

### 后端 (API)
- **Fastify** - 高性能 Node.js 框架
- **NeDB** - 轻量级 JSON 数据库
- **TypeScript** - 类型安全

### 前端 (Web)
- **React** - UI 框架
- **TypeScript** - 类型安全
- **Vite** - 构建工具
- **React Router** - 路由管理
- **TanStack Query** - 数据获取和缓存
- **Tailwind CSS** - 样式框架
- **shadcn/ui** - UI 组件库
- **Axios** - HTTP 客户端
- **Lucide React** - 图标库

## 📡 API 端点

### 基础 URL: `http://localhost:3001/api`

| 端点 | 方法 | 描述 |
|------|------|------|
| `/stats` | GET | 获取统计信息 |
| `/bookmarks` | GET | 获取书签列表（支持搜索/排序/limit） |
| `/bookmarks?search=keyword` | GET | 搜索书签 |
| `/bookmarks/:id` | GET | 获取书签详情 |

### `/api/bookmarks` 查询参数

- `search`: 关键字（匹配作者/内容）
- `limit`: 返回条数上限（数字）
- `sortBy`: `bookmarkedAt`（收藏顺序）或 `createdAt`（发布时间）
- `sortOrder`: `asc` 或 `desc`

> `sortBy=bookmarkedAt` 时会优先使用 X Bookmarks 时间线返回的 `entry.sortIndex` 排序，从而与 X 页面上的书签顺序一致。

### 示例请求

```bash
# 获取统计
curl http://localhost:3001/api/stats

# 获取所有书签
curl http://localhost:3001/api/bookmarks

# 搜索书签
curl http://localhost:3001/api/bookmarks?search=react

# 按收藏顺序倒序（推荐，接近 X 的默认顺序）
curl "http://localhost:3001/api/bookmarks?sortBy=bookmarkedAt&sortOrder=desc"

# 获取单个书签详情
curl http://localhost:3001/api/bookmarks/BOOKMARK_ID
```

## 🔧 开发指南

### 安装依赖

```bash
# API 服务器依赖
cd api && npm install

# Web 前端依赖
cd web && npm install

# 共享类型包依赖
cd shared && npm install
```

### 构建生产版本

```bash
# 构建 API 和 Web
npm run build:all

# 或分别构建
npm run build:api
npm run build:web
```

### 数据流程

1. **提取器运行**: `npm run extract`
   - 从 Chrome 提取书签
   - 保存到 `data/tweets.db` 和 `data/bookmarks.db`

2. **API 服务器启动**: `npm run dev:api`
   - 读取 NeDB 数据库
   - 提供 REST API 接口

3. **Web 前端访问**: http://localhost:5173
   - 通过 API 获取数据
   - 展示在现代化 UI 中

## 🎯 使用流程

### 1. 首次使用

```bash
# 1. 启动 Chrome 调试模式
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 \
  --user-data-dir="/tmp/chrome-debug"

# 2. 在 Chrome 中登录 Twitter/X 并访问书签页

# 3. 运行提取器
npm run extract

# 4. 启动 Web 界面
npm run dev:all

# 5. 访问 http://localhost:5173
```

### 2. 日常使用

如果已经提取过书签，直接启动 Web 界面即可：

```bash
npm run dev:all
```

## 🐛 故障排查

### API 服务器无法启动

```bash
# 检查端口是否被占用
lsof -i :3001

# 杀死占用进程
kill -9 <PID>
```

### Web 前端无法连接 API

1. 确认 API 服务器在运行 (`http://localhost:3001/health`)
2. 检查 CORS 配置 (`api/src/index.ts`)
3. 查看浏览器控制台错误信息

### 数据库为空

1. 确认 `data/` 目录存在
2. 运行提取器：`npm run extract`
3. 检查 `data/tweets.db` 和 `data/bookmarks.db` 文件是否有内容

## ⚠️ 关于“收藏时间”显示

UI 中的 `Bookmarked ...` 文案来源于 `Bookmark.bookmarkedAt` 字段，该字段目前更接近“本次采集时间/旧数据保留值”。书签列表的“收藏时间/收藏顺序”排序以 `sortIndex` 为准（与 X 的书签时间线顺序一致）。

## 🚧 后续迭代计划

### 第二阶段
- [ ] 高级筛选（日期范围、作者、互动数）
- [ ] 统计图表（Recharts 可视化）
- [ ] 作者专页
- [ ] 媒体 Lightbox

### 第三阶段
- [ ] 无限滚动
- [ ] 暗色模式
- [ ] 导出功能 (JSON/Markdown/CSV)
- [ ] 键盘快捷键

## 📝 贡献

欢迎提交 Issue 和 Pull Request！

## 📄 许可证

MIT
