/** Purpose: Center the active tab in a horizontally scrollable tab bar and mark which edges still hide tabs. */
import { useLayoutEffect, type RefObject } from 'react';

/** Scroll the active tab into the middle of its bar and keep a `data-fade` attribute describing hidden content.
 * @param ref Scrollable tab bar.
 * @param activeKey Identifies the active tab; changing it recenters.
 * @returns Nothing.
 */
export function useTabScroll(
  ref: RefObject<HTMLElement | null>,
  activeKey: string,
): void {
  useLayoutEffect(
    /** Center the active tab, then track overflow on scroll and resize. @returns Listener cleanup. */ () => {
      const bar = ref.current;
      if (!bar) return;
      const active = bar.querySelector<HTMLElement>('.active');
      if (active) {
        bar.scrollLeft =
          active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
      }
      /** Record which sides hide tabs. @returns Nothing. */
      function markEdges(): void {
        const node = ref.current;
        if (!node) return;
        const left = node.scrollLeft > 1;
        const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
        node.dataset.fade =
          left && right ? 'both' : left ? 'left' : right ? 'right' : 'none';
      }
      markEdges();
      bar.addEventListener('scroll', markEdges, { passive: true });
      const observer =
        typeof ResizeObserver === 'undefined'
          ? null
          : new ResizeObserver(markEdges);
      observer?.observe(bar);
      return /** Remove listeners. @returns Nothing. */ () => {
        bar.removeEventListener('scroll', markEdges);
        observer?.disconnect();
      };
    },
    [ref, activeKey],
  );
}
