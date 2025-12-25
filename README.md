# X(Twitter) 书签提取工具 - 演示版

一个使用Playwright自动化提取X(Twitter)书签及相关推文的工具。

## 功能特性

- ✅ 提取书签推文的完整信息(作者、内容、互动数据等)
- ✅ 自动提取引用推文(Quote tweets)
- ✅ 提取对话线程(回复链)
- ✅ 保存媒体URL(图片、视频)
- ✅ 使用NeDB存储为JSON格式
- ✅ 连接已登录的Chrome浏览器

## 演示版限制

当前为演示版本,有以下限制:
- 只处理前10条书签
- 引用深度限制为3层
- 对话线程限制为5条推文

验证效果后可扩展为完整版。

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

在打开的Chrome浏览器中登录你的X(Twitter)账号。

### 4. 运行程序

```bash
npm start
```

或者开发模式:
```bash
npm run dev
```

## 输出数据

程序运行后,数据将保存在以下位置:

- `data/tweets.db` - 所有提取的推文
- `data/bookmarks.db` - 书签索引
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
x-bookmark/
├── src/
│   ├── index.ts                 # 主程序入口
│   ├── config/config.ts         # 配置
│   ├── browser/
│   │   ├── browserManager.ts    # 浏览器连接管理
│   │   └── selectors.ts         # X平台选择器
│   ├── scrapers/
│   │   ├── bookmarkScraper.ts   # 书签列表扫描
│   │   ├── tweetScraper.ts      # 推文提取
│   │   └── threadScraper.ts     # 对话线程提取
│   ├── storage/
│   │   └── database.ts          # 数据库接口
│   ├── utils/
│   │   └── logger.ts            # 日志工具
│   └── types/
│       └── index.ts             # 类型定义
├── data/                        # 数据输出目录
├── logs/                        # 日志目录
└── dist/                        # 编译输出
```

## 配置说明

在`src/config/config.ts`中可以调整以下参数:

- `scraping.limit`: 处理书签数量(默认10)
- `scraping.requestDelay`: 请求延迟范围
- `scraping.maxQuoteDepth`: 引用深度(默认3)
- `scraping.maxThreadDepth`: 线程深度(默认5)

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

## 下一步计划

验证演示版效果后,将实现完整版本:
- 处理所有书签(无数量限制)
- 支持全量/增量模式
- 完整的错误处理和重试
- 进度保存和断点续传
- 并发处理优化

## 许可证

MIT
