/** Purpose: Position a sliding indicator element over the active item inside a navigation, tab or segmented-control container. */
import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Synchronize CSS custom properties (--x, --y, --w, --h) on a sliding indicator child to match the active element without animating the initial mount.
 * @param containerRef Ref to the positioned parent container holding the items and [data-sliding-indicator] child.
 * @param activeSelector CSS selector matching the currently active item inside the container.
 * @param depKey Optional key triggering re-measurement when the active route or tab changes.
 * @returns Nothing.
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  depKey?: string | number | boolean,
): void {
  const hasMountedRef = useRef(false);

  useLayoutEffect(
    /** Measures the active item and updates indicator CSS variables on change and resize. @returns Cleanup removing resize observers. */ () => {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      const indicator = container.querySelector<HTMLElement>(
        '[data-sliding-indicator]',
      );
      if (!indicator) {
        return;
      }

      /** Updates indicator coordinates from the active item geometry. @param animate Whether CSS transitions should be enabled. @returns Nothing. */
      function measure(animate: boolean): void {
        if (!container || !indicator) {
          return;
        }
        const active = container.querySelector<HTMLElement>(activeSelector);
        if (!active) {
          indicator.dataset.visible = 'false';
          return;
        }
        if (!animate) {
          indicator.dataset.ready = 'false';
        }
        indicator.style.setProperty('--x', `${active.offsetLeft}px`);
        indicator.style.setProperty('--y', `${active.offsetTop}px`);
        indicator.style.setProperty('--w', `${active.offsetWidth}px`);
        indicator.style.setProperty('--h', `${active.offsetHeight}px`);
        indicator.dataset.visible = 'true';
        if (!animate) {
          requestAnimationFrame(
            /** Enables sliding transitions after the first paint settles. @returns Nothing. */ () => {
              indicator.dataset.ready = 'true';
            },
          );
        } else {
          indicator.dataset.ready = 'true';
        }
      }

      measure(hasMountedRef.current);
      hasMountedRef.current = true;

      /** Re-measures indicator geometry on window resize without unintended fly-in. @returns Nothing. */
      function handleResize(): void {
        measure(false);
      }
      window.addEventListener('resize', handleResize);

      let observer: ResizeObserver | null = null;
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(
          /** Re-measures indicator when container layout width changes. @returns Nothing. */ () => {
            measure(false);
          },
        );
        observer.observe(container);
      }

      return /** Cleans up resize listeners and observers. @returns Nothing. */ () => {
        window.removeEventListener('resize', handleResize);
        observer?.disconnect();
      };
    },
    [activeSelector, containerRef, depKey],
  );
}
