import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { config } from '../config/config';
import { logger } from '../utils/logger';

export class BrowserManager {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;

  async connect(): Promise<{ browser: Browser; context: BrowserContext; page: Page }> {
    try {
      logger.info(`正在连接到Chrome调试端口: ${config.browser.cdpUrl}`);

      this.browser = await chromium.connectOverCDP(config.browser.cdpUrl);
      const contexts = this.browser.contexts();

      if (contexts.length === 0) {
        throw new Error('未找到浏览器上下文,请确保Chrome已启动');
      }

      // Use the default context which should have the user's login session
      this.context = contexts[0];
      const pages = this.context.pages();

      // Try to find an existing X page, or use the first page
      this.page = pages.find(p => p.url().includes('x.com') || p.url().includes('twitter.com'))
                  || pages[0]
                  || await this.context.newPage();

      logger.info('✓ 成功连接到浏览器');

      return {
        browser: this.browser,
        context: this.context,
        page: this.page,
      };
    } catch (error) {
      logger.error('连接浏览器失败:', error);
      throw new Error(
        '无法连接到Chrome。请确保已启动Chrome调试模式:\n' +
        '/Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --remote-debugging-port=9222'
      );
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      logger.info('浏览器连接已关闭');
    }
  }

  getPage(): Page {
    if (!this.page) {
      throw new Error('页面未初始化');
    }
    return this.page;
  }
}
