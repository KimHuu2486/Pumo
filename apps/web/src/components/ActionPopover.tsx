/** Purpose: Reveal secondary action groups in a top-layer popover tethered to a trigger button. */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { JSX, ReactNode, ToggleEvent } from 'react';

interface ActionPopoverProps {
  label: string;
  triggerContent?: ReactNode;
  triggerClassName?: string;
  panelClassName?: string;
  align?: 'start' | 'end';
  closeOnKey?: string;
  children: (closePopover: () => void) => ReactNode;
}

/** Render a non-modal popover button group with CSS anchor positioning and viewport fallback.
 * @returns Rendered interface.
 */
export function ActionPopover({
  label,
  triggerContent,
  triggerClassName = 'popover-more-button',
  panelClassName = '',
  align = 'end',
  closeOnKey,
  children,
}: ActionPopoverProps): JSX.Element {
  const rawId = useId();
  const panelId = `pumo-popover-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);

  const closePopover = useCallback(
    /** Runs the callback for the current operation. @returns No value. */ (): void => {
      const panel = document.getElementById(panelId);
      if (panel && typeof panel.hidePopover === 'function') {
        try {
          panel.hidePopover();
        } catch {
          setExpanded(false);
        }
      } else {
        setExpanded(false);
      }
    },
    [panelId],
  );

  useEffect(
    /** Hides the native top-layer popover DOM element whenever closeOnKey (such as route path) changes. @returns Nothing. */ () => {
      if (closeOnKey === undefined) {
        return;
      }
      const panel = panelRef.current;
      if (
        panel &&
        typeof panel.hidePopover === 'function' &&
        panel.matches(':popover-open')
      ) {
        try {
          panel.hidePopover();
        } catch {
          // Ignore when popover is already closed.
        }
      }
    },
    [closeOnKey],
  );

  /** Handles toggle.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function handleToggle(event: ToggleEvent<HTMLDivElement>): void {
    const isOpen = event.newState === 'open';
    setExpanded(isOpen);

    if (
      isOpen &&
      typeof CSS !== 'undefined' &&
      !CSS.supports('position-area', 'block-end')
    ) {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) {
        return;
      }
      const triggerRect = trigger.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const gap = 6;
      let top = triggerRect.bottom + gap;
      if (
        top + panelRect.height > window.innerHeight - 12 &&
        triggerRect.top - gap - panelRect.height >= 12
      ) {
        top = triggerRect.top - gap - panelRect.height;
      }
      let left =
        align === 'end'
          ? triggerRect.right - panelRect.width
          : triggerRect.left;
      left = Math.max(
        12,
        Math.min(left, window.innerWidth - panelRect.width - 12),
      );
      panel.style.top = `${top}px`;
      panel.style.left = `${left}px`;
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={triggerContent ? undefined : label}
        aria-expanded={expanded}
        popoverTarget={panelId}
      >
        {triggerContent ?? <span aria-hidden="true">⋯</span>}
      </button>
      <div
        ref={panelRef}
        id={panelId}
        popover="auto"
        onToggle={handleToggle}
        className={`anchored-popover anchored-popover--${align} ${panelClassName}`.trim()}
      >
        {children(closePopover)}
      </div>
    </>
  );
}
