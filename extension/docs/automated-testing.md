# Chrome 扩展自动化测试方案

## 背景问题

| 浏览器 | `--load-extension` | X.com 登录 |
|--------|-------------------|------------|
| Google Chrome 137+ | ❌ 已移除 | ✅ 正常 |
| Playwright 控制的浏览器 | ✅ 支持 | ❌ 被检测拦截 |

**矛盾**：
- Chrome 137+ 移除了 `--load-extension` 命令行参数，无法通过命令行加载未打包的扩展
- Playwright 的 Chromium 支持该参数，但 X.com 会检测到自动化环境并拒绝登录

## 解决方案：分离登录和测试

### 核心思路

1. **一次性登录**：用 Chromium 命令行直接启动（非 Playwright 控制），手动登录 X.com
2. **自动化测试**：Playwright 通过 Chrome DevTools Protocol (CDP) 连接到已登录的浏览器

### 为什么有效

- Chromium 命令行直接启动 → X.com 无法检测自动化 → 可以正常登录
- 登录状态保存在 `user-data-dir` → 下次启动自动恢复 session
- Playwright 通过 CDP 连接 → 可以自动化操作，但不触发登录检测（已有 session）

## 实现

### 目录结构

```
extension/
├── scripts/
│   ├── setup-chromium.sh      # 一次性登录设置
│   ├── run-test.ts            # 连接已登录浏览器进行测试
│   ├── start-extraction.ts    # 自动开始提取书签
│   └── dev-server.ts          # 开发时热重载
├── package.json
└── docs/
    └── automated-testing.md   # 本文档
```

### 关键参数

```bash
chromium \
  --remote-debugging-port=9222 \             # CDP 调试端口
  --user-data-dir=/tmp/chromium-tweetpins \  # 保存登录状态
  --load-extension=/path/to/extension \      # 加载扩展
  --disable-extensions-except=/path/to/extension
```

### 使用的浏览器

Playwright 自带的 Chromium（非 Google Chrome）：
```
~/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome
```

安装方式：
```bash
npx playwright install chromium
```

## 使用方法

### 步骤 1：一次性登录设置

```bash
cd extension
npm run setup
```

这会：
1. 启动 Playwright 的 Chromium
2. 加载 TweetPins 扩展
3. 打开 x.com/i/bookmarks
4. 等待你手动登录

登录后关闭浏览器，登录状态会保存到 `/tmp/chromium-tweetpins`。

### 步骤 2：自动化测试

```bash
# 启动浏览器并连接
npm run test:extension

# 或者运行完整提取测试
npx tsx scripts/start-extraction.ts
```

### 步骤 3：查看结果

```bash
# 启动后端 API（如果未运行）
cd ../extension-api && npm run dev

# 启动前端
cd ../web && VITE_API_BASE_URL=http://localhost:3002/api npm run dev

# 打开浏览器访问
# http://localhost:5173
```

## npm scripts

```json
{
  "scripts": {
    "setup": "bash scripts/setup-chromium.sh",
    "test:extension": "tsx scripts/run-test.ts"
  }
}
```

## 技术细节

### CDP 连接

Playwright 通过 CDP 连接到已运行的浏览器：

```typescript
import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://localhost:9222");
const context = browser.contexts()[0];
```

### 检测扩展是否加载

```typescript
const workers = context.serviceWorkers();
const extWorker = workers.find(w => w.url().includes("chrome-extension://"));

if (extWorker) {
  const extensionId = extWorker.url().split("/")[2];
  console.log(`扩展已加载: ${extensionId}`);
}
```

### 操作扩展 Popup

```typescript
const popupPage = await context.newPage();
await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
await popupPage.click('button:has-text("Start")');
```

## 注意事项

1. **登录状态过期**：如果 X.com session 过期，需要重新运行 `npm run setup` 登录

2. **端口冲突**：确保 9222 端口未被占用
   ```bash
   # 检查端口
   ss -tlnp | grep 9222

   # 杀死占用进程
   pkill -f "remote-debugging-port=9222"
   ```

3. **扩展更新**：修改扩展代码后，需要重启浏览器才能加载新版本

4. **用户数据目录**：`/tmp/chromium-tweetpins` 在系统重启后可能被清除，需要重新登录

## 参考资料

- [Playwright Chrome Extensions 文档](https://playwright.dev/docs/chrome-extensions)
- [Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/)
- [Playwright GitHub Issue #37017](https://github.com/microsoft/playwright/issues/37017) - Chrome 移除 --load-extension 讨论
