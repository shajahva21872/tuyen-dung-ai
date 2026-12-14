import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:3101',
    viewport: { width: 1440, height: 960 },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node dist/api/server.js',
    env: { PORT: '3101', DEMO_MODE: 'true', NODE_ENV: 'test', DEMO_DB_DIR: 'memory://', DATABASE_URL: '', INLINE_WORKER: 'true' },
    url: 'http://127.0.0.1:3101/api/ready',
    timeout: 60_000,
  },
});
