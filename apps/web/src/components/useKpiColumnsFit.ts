/** Purpose: Switch the phone secondary figures to a one-per-row list when a number cannot fit one of three columns (spec 13.7 point 3). */
import { useLayoutEffect, type RefObject } from 'react';

const COLUMNS = 3;
/** Column gap of the phone grid in figures.css; measured against it even while the list layout is active. */
const GRID_GAP = 8;

/** Measure a figure's number independently of the column it currently sits in.
 * @param value Number element holding sign, digits and currency.
 * @returns Natural width in CSS pixels.
 */
function naturalWidth(value: Element): number {
  let width = 0;
  for (const part of value.children) {
    width +=
      (part as HTMLElement).offsetWidth +
      parseFloat(getComputedStyle(part).marginLeft);
  }
  return width;
}

/** Mark the figure container with `data-layout="list"` while any number is wider than a third of the row.
 * Runs after every render because amounts animate, and again when the container or a number resizes.
 * @param ref Container of the secondary figures.
 * @returns Nothing.
 */
export function useKpiColumnsFit(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(
    /** Measure now and watch for size changes. @returns Observer cleanup. */ () => {
      const container = ref.current;
      if (!container) return;
      /** Compare the widest number with one column of the phone grid. @returns Nothing. */
      function measure(): void {
        const node = ref.current;
        if (!node) return;
        const column = (node.clientWidth - GRID_GAP * (COLUMNS - 1)) / COLUMNS;
        const tooWide = [...node.querySelectorAll('.kpi-value')].some(
          /** Check one number. @param value Number element. @returns Whether it overflows a column. */ (
            value,
          ) => naturalWidth(value) > column + 0.5,
        );
        if (tooWide) node.dataset.layout = 'list';
        else delete node.dataset.layout;
      }
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(container);
      for (const part of container.querySelectorAll('.kpi-value > *')) {
        observer.observe(part);
      }
      return /** Stop watching. @returns Nothing. */ () =>
        observer.disconnect();
    },
  );
}
