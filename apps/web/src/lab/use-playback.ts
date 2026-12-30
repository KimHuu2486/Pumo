/** Purpose: Scrub one captured operation without changing the workspace. */
import { useState, useEffect } from 'react';
/** Control the current recorded step. @param last Final index. @param animate Start at the first step and play automatically. @returns Cursor and controls. */
export function usePlayback(last: number, animate = false) {
  const [cursor, setCursor] = useState(animate ? 0 : last);
  const [playing, setPlaying] = useState(animate);
  const [speed, setSpeed] = useState(1);
  const done = cursor === last;
  useEffect(
    /** Move through a captured timeline without dispatching. @returns Timer cleanup. */ () => {
      if (!playing) return;
      const timer = window.setTimeout(
        /** Advance only the local cursor. @returns Nothing. */ () => {
          if (cursor + 1 >= last) setPlaying(false);
          setCursor(Math.min(last, cursor + 1));
        },
        850 / speed,
      );
      return /** Stop on unmount. @returns Nothing. */ () =>
        window.clearTimeout(timer);
    },
    [cursor, playing, last, speed],
  );
  /** Inspect an exact recorded step. @param n Step index. @returns Nothing. */
  function seek(n: number) {
    setPlaying(false);
    setCursor(n);
  }

  return {
    cursor,
    playing,
    speed,
    setSpeed,
    done,
    last,
    seek,
    setPlaying,
    setCursor,
  };
}
