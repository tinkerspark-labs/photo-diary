import { defineConfig } from '@playwright/test';

// End-to-end tests run against the real image in the dev compose project (DD-27, G-24).
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  timeout: 60_000,
  expect: { timeout: 20_000 }, // the phone and laptop runs share one server, which takes two photos at a time
  use: { baseURL: 'http://localhost:8088', storageState: 'e2e/.auth/state.json' },
  projects: [
    {
      name: 'phone',
      testIgnore: /unreachable|backup/,
      use: { viewport: { width: 360, height: 800 } },
    },
    {
      name: 'laptop',
      testIgnore: /unreachable|backup/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    // These stop and start the container, so they run after everything else, one after the other.
    {
      name: 'unreachable-phone',
      testMatch: /unreachable/,
      dependencies: ['phone', 'laptop'],
      use: { viewport: { width: 360, height: 800 } },
    },
    {
      name: 'unreachable-laptop',
      testMatch: /unreachable/,
      dependencies: ['unreachable-phone'],
      use: { viewport: { width: 1440, height: 900 } },
    },
    // A restore replaces everything on the server, so it runs last and alone.
    {
      name: 'restore',
      testMatch: /backup\.spec/,
      dependencies: ['unreachable-laptop'],
      use: { viewport: { width: 1440, height: 900 } },
    },
  ],
});
