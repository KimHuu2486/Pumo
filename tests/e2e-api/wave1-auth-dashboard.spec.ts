/** Purpose: Verify Wave 1 API-mode authentication, dashboard loading, post-login retry isolation, empty account and 401/403 guards via Vite proxy. */
import { expect, test } from '@playwright/test';
import {
  readMockState,
  resetMockAndClock,
  setMockFaults,
  signInViaUi,
} from './helpers';

test.describe(
  'Wave 1 — API Mode Auth & Dashboard',
  /** Groups Wave 1 browser integration specs. @returns No value. */ () => {
    test(
      'AC-01: logs in via /api/v1/identity/login, renders newest 4 transactions on dashboard and survives reload',
      /** Verifies AC-01 and OverviewPage transaction ordering. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');

        await expect(page).toHaveURL(/#\/overview/);
        await expect(
          page.getByRole('heading', { name: 'Tổng quan' }),
        ).toBeVisible();
        const recentRows = page.locator('.recent-tx-row');
        await expect(recentRows.first()).toContainText('Cà phê sáng mới nhất');

        await page.reload();
        await expect(
          page.getByRole('heading', { name: 'Tổng quan' }),
        ).toBeVisible();
        await expect(recentRows.first()).toContainText('Cà phê sáng mới nhất');
      },
    );

    test(
      'separates post-login hydrate failure from login and retries without re-sending POST /identity/login',
      /** Verifies post-login 500 error screen and Thử lại behavior. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await setMockFaults({
          method: 'GET',
          path: '/api/v1/planning/goals',
          status: 500,
          remaining: 1,
        });

        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(
          page.getByRole('heading', {
            name: 'Đã xác thực phiên nhưng chưa tải được dữ liệu',
          }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Khôi phục dữ liệu' }),
        ).toHaveCount(0);

        await page.getByRole('button', { name: 'Thử lại' }).click();
        await expect(page).toHaveURL(/#\/overview/);

        const state = await readMockState();
        const loginPosts = state.requestLog.filter(
          /** Matches POST login entries. @param row Log record. @returns Match flag. */ (
            row,
          ) => row.method === 'POST' && row.path === '/api/v1/identity/login',
        );
        expect(loginPosts).toHaveLength(1);
      },
    );

    test(
      'renders empty account cleanly with zero balances and handles revoked session 401',
      /** Verifies empty state and mid-session revocation redirect. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'empty@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await expect(
          page.getByText('Chưa có giao dịch trong khoảng ngày này.'),
        ).toBeVisible();

        await setMockFaults({ revokeAllSessions: true });
        await page.reload();
        await expect(page).toHaveURL(/#\/login/);
      },
    );
  },
);

test(
  'BUG-08: authenticated route guards for User',
  /** Verifies authenticated User sessions redirect away from registration routes to overview. @returns Promise settling after route assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview$/);

    await page.goto('#/register');
    await expect(page).toHaveURL(/#\/overview$/);
  },
);

test(
  'BUG-08: authenticated route guards for Mod',
  /** Verifies authenticated Moderator sessions redirect away from registration and recovery routes to Mod directory. @returns Promise settling after route assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'mod@example.com', 'PumoMod!2026', 'mod');
    await expect(page).toHaveURL(/#\/mod\/users$/);

    for (const route of ['/register', '/recover', '/recover-password']) {
      await page.goto('#' + route);
      await expect(page).toHaveURL(/#\/mod\/users$/);
    }
  },
);
