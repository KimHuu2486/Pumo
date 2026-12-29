/** Purpose: Render the draggable 56px floating Pumi launcher button with edge snapping, dismiss drop zone and viewport resize clamping. */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import {
  setPumiLauncher,
  useUiPreferences,
} from '../../app/platform/ui-preferences';
import pumiLauncherArt from '../../assets/pumi-launcher.webp';
import { Icon } from '../../components/Button';
import {
  isInDismissZone,
  isMovedFromDefault,
  isTap,
  LAUNCHER_SIZE,
  launcherBottomReserved,
  launcherClearance,
  launcherPosition,
  snapFromDrop,
  type ViewportSize,
} from './launcher-geometry';
import { useHideOnScroll } from './useHideOnScroll';

interface PumiLauncherProps {
  path: string;
  hidden?: boolean;
  onOpen: (origin: { x: number; y: number }) => void;
  onDismissed: () => void;
  buttonRef?: RefObject<HTMLButtonElement | null>;
}

const ZERO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

/** Check whether the floating launcher must remain hidden on the current route.
 * @param path Active hash route path.
 * @returns True on /pumi, auth routes and moderator portal routes.
 */
function isHiddenRoute(path: string): boolean {
  return (
    path === '/pumi' ||
    path === '/login' ||
    path === '/register' ||
    path === '/recover' ||
    path.startsWith('/mod')
  );
}

/** Read current browser viewport dimensions safely.
 * @returns Viewport width and height in CSS pixels.
 */
function readViewport(): ViewportSize {
  if (typeof window === 'undefined') return { width: 1440, height: 900 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Render the floating draggable Pumi button with edge snapping and bottom-center dismiss zone.
 * @param props Current route, panel visibility override, open/dismiss callbacks and optional button ref.
 * @returns Launcher button and drag dismiss target, or null when hidden.
 */
export function PumiLauncher({
  path,
  hidden = false,
  onOpen,
  onDismissed,
  buttonRef,
}: PumiLauncherProps): JSX.Element | null {
  const { pumiLauncher } = useUiPreferences();
  const [viewport, setViewport] = useState<ViewportSize>(readViewport);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [overDismiss, setOverDismiss] = useState(false);
  const [snapping, setSnapping] = useState(false);

  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const localRef = useRef<HTMLButtonElement>(null);
  const resolvedRef = buttonRef ?? localRef;

  useEffect(
    /** Re-clamp launcher position whenever the window resizes. @returns Resize listener cleanup. */ () => {
      /** Update stored viewport state from window dimensions. @returns Nothing. */
      function onResize(): void {
        setViewport(readViewport());
      }
      window.addEventListener('resize', onResize);
      return /** Remove resize listener. @returns Nothing. */ () =>
        window.removeEventListener('resize', onResize);
    },
    [],
  );

  const shown =
    viewport.width > 900 &&
    !hidden &&
    pumiLauncher.visible &&
    !isHiddenRoute(path);
  const steppedAside = useHideOnScroll(
    shown && !dragPos && !isMovedFromDefault(pumiLauncher),
    resolvedRef,
  );

  useLayoutEffect(
    /** Publish the page padding the docked button needs, from the same geometry that places it. @returns Cleanup removing the property. */ () => {
      if (!shown) return;
      const root = document.documentElement.style;
      root.setProperty(
        '--launcher-clearance',
        `${launcherClearance(viewport.width)}px`,
      );
      return /** Drop the property when the button leaves the page. @returns Nothing. */ () => {
        root.removeProperty('--launcher-clearance');
      };
    },
    [shown, viewport.width],
  );

  if (!shown) {
    return null;
  }

  const reserved = launcherBottomReserved(viewport.width);
  const docked = launcherPosition(
    pumiLauncher,
    viewport,
    ZERO_INSETS,
    reserved,
  );
  const pos = dragPos ?? docked;

  /** Begin pointer drag tracking with pointer capture.
   * @param event Pointer down event.
   * @returns Nothing.
   */
  function handlePointerDown(event: PointerEvent<HTMLButtonElement>): void {
    if (event.button !== 0) return;
    setSnapping(false);
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: docked.x,
      originY: docked.y,
      moved: false,
    };
  }

  /** Update floating position live while dragging beyond the 6px tap threshold.
   * @param event Pointer move event.
   * @returns Nothing.
   */
  function handlePointerMove(event: PointerEvent<HTMLButtonElement>): void {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.startX;
    const dy = event.clientY - start.startY;
    if (!start.moved && isTap(dx, dy)) return;
    start.moved = true;
    const nextX = Math.max(
      0,
      Math.min(viewport.width - LAUNCHER_SIZE, start.originX + dx),
    );
    const nextY = Math.max(
      0,
      Math.min(viewport.height - LAUNCHER_SIZE, start.originY + dy),
    );
    setDragPos({ x: nextX, y: nextY });
    setOverDismiss(
      isInDismissZone(
        { x: nextX + LAUNCHER_SIZE / 2, y: nextY + LAUNCHER_SIZE / 2 },
        viewport,
      ),
    );
  }

  /** Finish pointer interaction: open chat on tap, hide if dropped in dismiss zone, or snap to edge.
   * @param event Pointer up or cancel event.
   * @returns Nothing.
   */
  function handlePointerUp(event: PointerEvent<HTMLButtonElement>): void {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    dragStartRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const dx = event.clientX - start.startX;
    const dy = event.clientY - start.startY;
    const wasTap = !start.moved && isTap(dx, dy);

    if (wasTap) {
      setDragPos(null);
      setOverDismiss(false);
      onOpen({
        x: docked.x + LAUNCHER_SIZE / 2,
        y: docked.y + LAUNCHER_SIZE / 2,
      });
      return;
    }

    const centerX = Math.max(
      0,
      Math.min(viewport.width, start.originX + dx + LAUNCHER_SIZE / 2),
    );
    const centerY = Math.max(
      0,
      Math.min(viewport.height, start.originY + dy + LAUNCHER_SIZE / 2),
    );
    setDragPos(null);
    setOverDismiss(false);

    if (isInDismissZone({ x: centerX, y: centerY }, viewport)) {
      setPumiLauncher({ visible: false });
      onDismissed();
      return;
    }

    const snapped = snapFromDrop(
      { x: centerX, y: centerY },
      viewport,
      ZERO_INSETS,
      reserved,
    );
    setSnapping(true);
    setPumiLauncher(snapped);
  }

  /** Activates the launcher for clicks from assistive technology or the DOM API. @param event Click event. @returns No value. */
  function handleClick(event: MouseEvent<HTMLButtonElement>): void {
    if (event.detail === 0) {
      onOpen({
        x: docked.x + LAUNCHER_SIZE / 2,
        y: docked.y + LAUNCHER_SIZE / 2,
      });
    }
  }

  return (
    <>
      {dragPos && (
        <div
          className={`pumi-dismiss-zone${overDismiss ? ' is-active' : ''}`}
          aria-hidden="true"
        >
          <Icon name="x" />
          <span>Thả vào đây để ẩn</span>
        </div>
      )}
      <button
        ref={resolvedRef}
        type="button"
        className={`pumi-launcher${dragPos ? ' is-dragging' : ''}${snapping ? ' is-snapping' : ''}`}
        aria-label="Mở chat với Pumi"
        data-hidden={steppedAside ? 'true' : 'false'}
        style={
          {
            '--lx': `${pos.x}px`,
            '--ly': `${pos.y}px`,
          } as CSSProperties
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={
          /** Allow keyboard Enter/Space to open Pumi chat. @param event Keyboard event. @returns Nothing. */ (
            event,
          ) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onOpen({
                x: docked.x + LAUNCHER_SIZE / 2,
                y: docked.y + LAUNCHER_SIZE / 2,
              });
            }
          }
        }
        onClick={handleClick}
        onTransitionEnd={
          /** Drop the snap easing once docked so later scroll motion uses its own timing. @returns Nothing. */ () =>
            setSnapping(false)
        }
      >
        <img src={pumiLauncherArt} alt="" width={40} height={45} />
      </button>
    </>
  );
}
