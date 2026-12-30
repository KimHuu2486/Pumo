/** Purpose: Provide inline currentColor SVG icon glyphs (24x24, 1.8px rounded stroke) replacing legacy img SVG assets. */
import type { JSX, ReactNode } from 'react';

const ICON_PATHS: Record<string, ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5M5.5 9v11h4.5v-6h4v6h4.5V9" />,
  wallet: (
    <>
      <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Zm0 0V6a2 2 0 0 1 2-2h10v3" />
      <path d="M15.5 12.5H20v4h-4.5a2 2 0 0 1 0-4Z" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="0.8" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  bars: <path d="M5 20v-7M10 20V6M15 20v-9M20 20V4" />,
  wifi: (
    <path d="M2 8a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0m-11 4a6 6 0 0 1 8 0m-4 4h.01" />
  ),
  flame: (
    <path d="M12 3c.5 3.5 5.5 5.5 5.5 11a5.5 5.5 0 0 1-11 0c0-2 1-3.5 2.2-4.8.3 1.4 1 2.3 1.8 2.8C10.3 9.5 10.5 6 12 3Z" />
  ),
  sparkles: (
    <path d="m11 4 1.9 5.1L18 11l-5.1 1.9L11 18l-1.9-5.1L4 11l5.1-1.9L11 4ZM19 2.5v4M17 4.5h4" />
  ),
  bell: (
    <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2.2 2.2 0 0 0 4 0" />
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.5-4.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  down: <path d="m6 9 6 6 6-6" />,
  up: <path d="m18 15-6-6-6 6" />,
  chat: (
    <path d="M5 6.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-4.5 3v-3H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z" />
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      <path d="m4 20 16-16" />
    </>
  ),
  layers: (
    <>
      <path d="m12 4 9 4.5-9 4.5-9-4.5L12 4Z" />
      <path d="m3 12.5 9 4.5 9-4.5M3 16.5 12 21l9-4.5" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8.5h3l1.8-3h6.4l1.8 3h3V19H4V8.5Z" />
      <circle cx="12" cy="13.5" r="3.3" />
    </>
  ),
  arrow: <path d="M5 12h13M13 6l6 6-6 6" />,
  income: <path d="M12 5v14M6 13l6 6 6-6" />,
  expense: <path d="M12 19V5M6 11l6-6 6 6" />,
  bank: (
    <path d="m3 9 9-5 9 5M5 10.5v7M9.5 10.5v7M14.5 10.5v7M19 10.5v7M3 20h18" />
  ),
  cash: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6.5 9.5v.01M17.5 14.5v.01" />
    </>
  ),
  ewallet: (
    <>
      <rect x="6.5" y="3" width="11" height="18" rx="2.5" />
      <path d="M11 17.5h2" />
    </>
  ),
  house: <path d="M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9.5 20v-6h5v6" />,
  fork: (
    <path d="M7 3v8M4.5 3v4.5a2.5 2.5 0 0 0 5 0V3M7 11v10M18 3c-2.2 1-3.5 3.7-3.5 7H18v11" />
  ),
  car: (
    <>
      <path d="M5 14 6.8 8.5A2 2 0 0 1 8.7 7h6.6a2 2 0 0 1 1.9 1.5L19 14" />
      <rect x="3.5" y="13.5" width="17" height="5" rx="1.5" />
      <path d="M6.5 18.5v1.5M17.5 18.5v1.5M7 16h.01M17 16h.01" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  swap: <path d="M5 8h14l-3.5-3.5M19 16H5l3.5 3.5" />,
  undo: <path d="m8 5-5 5 5 5M3 10h11a6 6 0 0 1 0 12" />,
  pencil: <path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4" />,
  pause: <path d="M8 5v14m8-14v14" />,
  play: <path d="M6 4v16l13-8z" />,
  archive: <path d="M3 4h18v4H3zM5 8v12h14V8m-9 5h4" />,
  signOut: <path d="M10 4H4v16h6m-1-8h12m-4-4 4 4-4 4" />,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />,
  trash: <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7" />,
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4 17 5-4.5 4 3.5 2.5-2 4.5 4" />
    </>
  ),
  send: <path d="M5 12h13M13 6l6 6-6 6" />,
  phone: (
    <>
      <rect x="6.5" y="3" width="11" height="18" rx="2.5" />
      <path d="M11 17.5h2" />
    </>
  ),
  shield: <path d="M12 3 19 6v5c0 4.6-3 8.1-7 10-4-1.9-7-5.4-7-10V6l7-3Z" />,
  food: (
    <path d="M7 3v8M4.5 3v4.5a2.5 2.5 0 0 0 5 0V3M7 11v10M18 3c-2.2 1-3.5 3.7-3.5 7H18v11" />
  ),
  book: (
    <>
      <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5v-15Z" />
      <path d="M5 20.5A2.5 2.5 0 0 0 7.5 23H19v-5" />
    </>
  ),
  in: <path d="M12 5v14M6 13l6 6 6-6" />,
  repeat: (
    <path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4" />
  ),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  sliders: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  drag: (
    <>
      <circle cx="9" cy="7" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="7" r="1" fill="currentColor" stroke="none" />
      <circle cx="9" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="9" cy="17" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="17" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  more: (
    <>
      <circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  minimize: <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />,
  maximize: <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />,
  moon: <path d="M20.9 14.1A9.1 9.1 0 0 1 9.9 3.1a9.1 9.1 0 1 0 11 11Z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
    </>
  ),
};

/** Render one inline currentColor SVG icon by registered icon name.
 * @param props Icon registry key and optional CSS className.
 * @returns Decorative SVG element.
 */
export function SvgIcon({
  name,
  className = '',
}: {
  name: string;
  className?: string;
}): JSX.Element {
  const glyph = ICON_PATHS[name] ?? ICON_PATHS.info;
  return (
    <svg
      className={`icon ${className}`.trim()}
      data-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {glyph}
    </svg>
  );
}
