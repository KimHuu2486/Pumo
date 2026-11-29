/** Purpose: Move the floating Pumi button out of the way while the page scrolls down (spec 13.4 point 6 and 13.7 point 2). */
import { useEffect, useState, type RefObject } from 'react';

const SCROLL_THRESHOLD_PX = 24;
const REST_DELAY_MS = 600;

/** Report whether the button should step aside: true after scrolling down more than 24px, false on scrolling up or after 600ms of rest.
 * @param enabled Whether the behavior applies: the button is on screen at its default dock and is not being dragged.
 * @param buttonRef Button that must stay visible while it has keyboard focus.
 * @returns True while the button should be hidden.
 */
export function useHideOnScroll(
  enabled: boolean,
  buttonRef: RefObject<HTMLElement | null>,
): boolean {
  const [away, setAway] = useState(false);

  useEffect(
    /** Follow window scrolling while enabled. @returns Listener cleanup. */ () => {
      if (!enabled) return;
      let lastY = window.scrollY;
      let downward = 0;
      let restTimer = 0;
      /** Update the hidden state from the latest scroll movement. @returns Nothing. */
      function onScroll(): void {
        const y = window.scrollY;
        const delta = y - lastY;
        lastY = y;
        if (delta > 0) {
          downward += delta;
          if (
            downward > SCROLL_THRESHOLD_PX &&
            document.activeElement !== buttonRef.current
          ) {
            setAway(true);
          }
        } else if (delta < 0) {
          downward = 0;
          setAway(false);
        }
        window.clearTimeout(restTimer);
        restTimer = window.setTimeout(
          /** Bring the button back once the page rests. @returns Nothing. */ () => {
            downward = 0;
            setAway(false);
          },
          REST_DELAY_MS,
        );
      }
      window.addEventListener('scroll', onScroll, { passive: true });
      return /** Stop following and show the button again. @returns Nothing. */ () => {
        window.removeEventListener('scroll', onScroll);
        window.clearTimeout(restTimer);
        setAway(false);
      };
    },
    [enabled, buttonRef],
  );

  return enabled && away;
}
