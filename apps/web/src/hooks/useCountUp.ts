/** Purpose: Animate numeric transitions smoothly with requestAnimationFrame while respecting reduced-motion preferences. */
import { useEffect, useRef, useState } from 'react';

/** Check whether reduced motion is currently enabled via app preference or OS media query.
 * @returns True when animations should be bypassed.
 */
export function isReducedMotion(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.dataset.reducedMotion === 'true') return true;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return true;
  }
  return false;
}

/** Count smoothly from the previous value (or explicit starting value) to the target number.
 * @param value Target numeric value.
 * @param opts Optional starting value for mount and duration in milliseconds.
 * @returns Current displayed integer value (immediately equals value under reduced motion).
 */
export function useCountUp(
  value: number,
  opts: { from?: number; durationMs?: number } = {},
): number {
  const durationMs = opts.durationMs ?? 750;
  const initialFrom = opts.from;
  const [displayed, setDisplayed] = useState<number>(
    /** Initialize displayed number respecting reduced motion. @returns Initial number. */ () =>
      isReducedMotion() || initialFrom === undefined ? value : initialFrom,
  );
  const currentRef = useRef<number>(displayed);

  useEffect(
    /** Animate displayed value toward the latest target via requestAnimationFrame. @returns Frame cancellation cleanup. */ () => {
      if (isReducedMotion()) {
        currentRef.current = value;
        return;
      }
      const startValue = currentRef.current;
      if (startValue === value) return;
      const startTime = performance.now();
      let frameId = 0;

      /** Advance one animation frame with cubic ease-out easing.
       * @param now High-resolution frame timestamp.
       * @returns Nothing.
       */
      function step(now: number): void {
        const progress = Math.max(
          0,
          Math.min(1, (now - startTime) / durationMs),
        );
        const eased = 1 - Math.pow(1 - progress, 3);
        const next = Math.round(startValue + (value - startValue) * eased);
        currentRef.current = next;
        setDisplayed(next);
        if (progress < 1) {
          frameId = requestAnimationFrame(step);
        } else {
          currentRef.current = value;
        }
      }

      frameId = requestAnimationFrame(step);
      return /** Cancel pending animation frame. @returns Nothing. */ () =>
        cancelAnimationFrame(frameId);
    },
    [value, durationMs],
  );

  return isReducedMotion() ? value : displayed;
}
