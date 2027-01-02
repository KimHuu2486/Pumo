/** Purpose: Guard against partial sprite cells during Pumi's wink and turn. */
import { expect, test } from '@playwright/test';

test(
  'Pumi shows only whole frames throughout the animation',
  /** Check the rendered positions between keyframes. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./#/login');
    const mascot = page.locator('.login-mascot .pumi-flight');
    await expect(mascot).toBeVisible();
    const cells = await mascot.evaluate(
      /** Sample one cycle, including the loop boundary. @param element Animated layer. @returns Number of distinct whole cells. */ (
        element,
      ) => {
        const positions = new Set<string>();
        const animations = element.getAnimations();
        for (const animation of animations) animation.pause();
        const style = getComputedStyle(element);
        for (let ms = 0; ms <= 6018; ms += 17) {
          for (const animation of animations) animation.currentTime = ms;
          for (const axis of [
            style.backgroundPositionX,
            style.backgroundPositionY,
          ]) {
            const index = (Number.parseFloat(axis) * 7) / 100;
            if (Math.abs(index - Math.round(index)) > 0.001) {
              throw new Error(
                `Partial Pumi frame at ${ms}ms: ${style.backgroundPosition}`,
              );
            }
          }
          positions.add(style.backgroundPosition);
        }
        return positions.size;
      },
    );
    expect(cells).toBe(64);
  },
);
