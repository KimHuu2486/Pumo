/** Purpose: Verify sign-in details in the account menu and sidebar. */
import { expect, test } from '@playwright/test';
import { login } from './prototype-helpers';

for (const provider of ['Zalo', 'Telegram']) {
  test(
    `shows the ${provider} label instead of a placeholder address`,
    /** Sign in with a sandbox provider and inspect both account surfaces. @param context Browser fixture. @returns Completion. */ async ({
      page,
      isMobile,
    }) => {
      await page.goto('./#/login');
      await page
        .getByRole('button', { name: `Tiếp tục với ${provider}` })
        .click();
      const trigger = page.locator('.account-button');
      const label = `Tài khoản ${provider}`;
      await expect(trigger).toBeVisible();
      if (!isMobile) {
        await expect(trigger.locator('.account-email')).toHaveText(label);
      }
      await trigger.click();
      await expect(page.locator('.account-popover-header .caption')).toHaveText(
        label,
      );
    },
  );
}

test(
  'keeps a regular email in the account menu',
  /** Check the email caption on a local account. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page);
    await page.locator('.account-button').click();
    await expect(page.locator('.account-popover-header .caption')).toHaveText(
      'kimhuu@example.com',
    );
  },
);

test(
  'contains a long name and email without widening the account menu',
  /** Load a long sandbox identity and measure the rendered account header. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page);
    const email = 'long.address.'.repeat(4) + 'test@example.com';
    await page.evaluate(
      /** Set the demo profile before reloading the workspace. @param address Long email fixture. @returns Nothing. */ (
        address,
      ) => {
        const key = 'pumo.prototype.state.v2';
        const state = JSON.parse(localStorage.getItem(key)!);
        const user = state.ledgers['demo-kim-huu'].profile;
        user.email = address;
        user.name = 'A'.repeat(50);
        localStorage.setItem(key, JSON.stringify(state));
      },
      email,
    );
    await page.reload();
    await page.locator('.account-button').click();
    const header = page.locator('.account-popover-header');
    await expect(header.locator('.caption')).toHaveAttribute('title', email);
    await expect(header.locator('strong')).toHaveText('A'.repeat(50));
    expect(
      await header.evaluate(
        /** Check that neither text line forces horizontal scrolling. @param element Account header. @returns Whether its contents fit. */ (
          element,
        ) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
  },
);
