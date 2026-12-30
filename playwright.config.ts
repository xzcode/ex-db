import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: ['ui.spec.ts','b11-*.spec.ts','b12-*.spec.ts','b13-*.spec.ts','b14-*.spec.ts','b15-*.spec.ts','b16-*.spec.ts','b17-*.spec.ts','b18-*.spec.ts','b19-*.spec.ts','b20-*.spec.ts','b21-*.spec.ts','b22-*.spec.ts','toolbar-polish.spec.ts'],
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    viewport: { width: 1440, height: 960 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {},
  },
  webServer: {
    command: 'npm exec vite -- --host 127.0.0.1 --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
})
