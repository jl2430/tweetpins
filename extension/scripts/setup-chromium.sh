#!/bin/bash
# 一次性设置：启动 Chromium 并登录 x.com
# 登录后关闭浏览器，之后可以用 Playwright 连接

EXTENSION_PATH="/home/bruce/tweetpins/extension"
USER_DATA_DIR="/tmp/chromium-tweetpins"
DEBUG_PORT=9222

# 获取 Playwright 的 Chromium 路径
CHROMIUM_PATH=$(npx playwright install chromium --dry-run 2>/dev/null | grep -oP '(?<=Chromium ).*' || true)

# 如果上面的方法不行，直接找 Playwright 的 Chromium
if [ -z "$CHROMIUM_PATH" ] || [ ! -f "$CHROMIUM_PATH" ]; then
    CHROMIUM_PATH=$(find ~/.cache/ms-playwright -name "chrome" -type f 2>/dev/null | head -1)
fi

if [ -z "$CHROMIUM_PATH" ] || [ ! -f "$CHROMIUM_PATH" ]; then
    echo "错误：找不到 Playwright Chromium"
    echo "请先运行: npx playwright install chromium"
    exit 1
fi

echo "=== Chromium 一次性登录设置 ==="
echo ""
echo "Chromium 路径: $CHROMIUM_PATH"
echo "扩展路径: $EXTENSION_PATH"
echo "用户数据目录: $USER_DATA_DIR"
echo "调试端口: $DEBUG_PORT"
echo ""

# 创建用户数据目录
mkdir -p "$USER_DATA_DIR"

echo "启动 Chromium..."
echo "请在浏览器中登录 x.com，登录后关闭浏览器"
echo ""

"$CHROMIUM_PATH" \
    --remote-debugging-port=$DEBUG_PORT \
    --user-data-dir="$USER_DATA_DIR" \
    --disable-extensions-except="$EXTENSION_PATH" \
    --load-extension="$EXTENSION_PATH" \
    --no-first-run \
    "https://x.com/i/bookmarks"

echo ""
echo "设置完成！之后运行测试: npm run test:extension"
