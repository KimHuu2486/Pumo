/** Purpose: Share fixed-baseline page headers, single-row sliding-indicator tabs, cards, info rows and action bars across features. */
import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { JSX, KeyboardEvent, ReactNode } from 'react';
import { useSlidingIndicator } from '../hooks/useSlidingIndicator';
import { useTabScroll } from '../hooks/useTabScroll';
import { ActionPopover } from './ActionPopover';
import { usePageChrome } from './page-chrome-context';

interface HeaderProps {
  title: string;
  actions?: ReactNode;
  /** A compact action alongside the mobile title. */
  mobileAction?: ReactNode;
  /** Narrowest viewport width at which the page actions still fit on the title row. */
  inlineActionsFrom?: number;
}

/** Track whether the viewport is narrower than a width.
 * @param width Breakpoint in CSS pixels; 0 disables the check.
 * @returns True while the viewport is narrower than the breakpoint.
 */
function useNarrowerThan(width: number): boolean {
  const subscribe = useCallback(
    /** Listen for breakpoint crossings. @param listener React store listener. @returns Unsubscribe callback. */ (
      listener: () => void,
    ) => {
      const query = window.matchMedia?.(`(max-width: ${width - 1}px)`);
      query?.addEventListener('change', listener);
      return /** Remove the media listener. @returns Nothing. */ () =>
        query?.removeEventListener('change', listener);
    },
    [width],
  );
  return useSyncExternalStore(
    subscribe,
    /** Read the current match. @returns Whether the viewport is narrower. */ () =>
      width > 0 &&
      (window.matchMedia?.(`(max-width: ${width - 1}px)`).matches ?? false),
    /** Assume a wide viewport without a browser. @returns False. */ () =>
      false,
  );
}

/** Render a fixed-baseline page header with shared desktop chrome controls and mobile action relocation.
 * @param props Page title, optional page-specific actions and the width from which they fit on the title row.
 * @returns Rendered header (plus mobile action row when viewport is narrow).
 */
export function PageHeader({
  title,
  actions,
  mobileAction,
  inlineActionsFrom = 0,
}: HeaderProps): JSX.Element {
  const chrome = usePageChrome();
  const isMobile = chrome?.isMobile ?? false;
  const crowded = useNarrowerThan(inlineActionsFrom);
  const actionsBelow = isMobile || crowded;

  return (
    <>
      <header className="feature-page-header" data-page-header="">
        <h1>{title}</h1>
        {isMobile && mobileAction}
        {!isMobile && (actions || chrome) && (
          <div className="feature-header-actions">
            {!actionsBelow && actions && (
              <div className="page-own-actions">{actions}</div>
            )}
            {chrome && (
              <div className="page-shared-chrome">
                {chrome.bell}
                {chrome.quickAdd}
              </div>
            )}
          </div>
        )}
      </header>
      {actionsBelow && actions && (
        <div className="page-actions-mobile">{actions}</div>
      )}
    </>
  );
}

export interface TabItem {
  label: string;
  shortLabel?: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  id?: string;
  badge?: number | string;
}

/** Render single-row route navigation tabs or keyboard-accessible local view tabs with a sliding active underline.
 * @param props Tab items and accessible navigation label.
 * @returns Rendered tab bar.
 */
export function Tabs({
  items,
  label,
  compactRoutes = false,
  menuNote,
}: {
  compactRoutes?: boolean;
  menuNote?: ReactNode;
  items: TabItem[];
  label: string;
}): JSX.Element {
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const local = items.every(
    /** Checks whether all tab items use local click handlers instead of links. @param item Tab descriptor. @returns True when href is omitted. */ (
      item,
    ) => !item.href,
  );
  const activeKey =
    items.find(
      /** Finds the active tab descriptor. @param item Tab descriptor. @returns Active flag. */ (
        item,
      ) => item.active,
    )?.label ?? '';

  useSlidingIndicator(navRef, 'a.active', activeKey);
  useSlidingIndicator(listRef, 'button.active', activeKey);
  useTabScroll(local ? listRef : navRef, activeKey);

  /** Handles keyboard navigation across local role="tab" controls.
   * @param event Keyboard event dispatched from the tablist.
   * @returns No value.
   */
  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const container = listRef.current;
    if (!container) {
      return;
    }
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
    );
    const currentIndex = buttons.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (currentIndex < 0 || buttons.length === 0) {
      return;
    }
    event.preventDefault();
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (currentIndex +
              (event.key === 'ArrowRight' ? 1 : -1) +
              buttons.length) %
            buttons.length;
    const targetButton = buttons[nextIndex];
    targetButton?.focus();
    targetButton?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    items[nextIndex]?.onClick?.();
  }

  if (!local) {
    // Keep the current route visible alongside the first two destinations.
    const selected = Math.max(
      2,
      items.findIndex(
        /** Find the selected route. @param item Route. @returns Active flag. */ (
          item,
        ) => Boolean(item.active),
      ),
    );
    const visible =
      compactRoutes && items.length > 3
        ? [items[0]!, items[1]!, items[selected]!]
        : items;
    const more = items.filter(
      /** Collect the remaining routes. @param item Route. @returns Whether hidden. */ (
        item,
      ) => !visible.includes(item),
    );
    return (
      <nav
        ref={navRef}
        className="phase2-tabs feature-tabs"
        aria-label={label}
        data-page-tabs=""
      >
        {visible.map(
          /** Renders one route tab anchor. @param item Tab descriptor. @returns Anchor element. */ (
            item,
          ) => (
            <a
              key={item.id ?? item.label}
              href={item.href}
              aria-label={
                compactRoutes && item.shortLabel ? item.label : undefined
              }
              className={item.active ? 'active' : ''}
              aria-current={item.active ? 'page' : undefined}
            >
              <span>
                {compactRoutes ? (item.shortLabel ?? item.label) : item.label}
              </span>
              {item.badge !== undefined && Number(item.badge) > 0 && (
                <span className="tab-badge">{item.badge}</span>
              )}
            </a>
          ),
        )}
        {more.length > 0 && (
          <ActionPopover
            label="Thêm mục"
            triggerClassName="tabs-more"
            closeOnKey={activeKey}
          >
            {
              /** List secondary destinations. @param close Close the menu. @returns Navigation links. */ (
                close,
              ) => (
                <div className="popover-action-list">
                  {more.map(
                    /** Render a route and its optional count. @param item Route. @returns A navigation link. */
                    (item) => (
                      <a
                        key={item.href}
                        href={item.href}
                        className="popover-action-item"
                        onClick={close}
                      >
                        {item.label}
                        {Number(item.badge) > 0 && (
                          <span className="tab-badge">{item.badge}</span>
                        )}
                      </a>
                    ),
                  )}
                  {menuNote}
                </div>
              )
            }
          </ActionPopover>
        )}
        <span
          className="tab-indicator"
          data-sliding-indicator=""
          aria-hidden="true"
        />
      </nav>
    );
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      className="phase2-tabs feature-tabs"
      data-page-tabs=""
      onKeyDown={handleTabKeyDown}
    >
      {items.map(
        /** Renders one local tab button. @param item Tab descriptor. @returns Button element. */ (
          item,
        ) => (
          <button
            key={item.id ?? item.label}
            type="button"
            role="tab"
            aria-selected={!!item.active}
            tabIndex={item.active ? 0 : -1}
            className={item.active ? 'active' : ''}
            onClick={
              /** Activates the clicked local tab and ensures visibility. @param event Click event. @returns No value. */ (
                event,
              ) => {
                event.currentTarget.scrollIntoView({
                  block: 'nearest',
                  inline: 'nearest',
                });
                item.onClick?.();
              }
            }
          >
            <span>{item.label}</span>
            {item.badge !== undefined && Number(item.badge) > 0 && (
              <span className="tab-badge">{item.badge}</span>
            )}
          </button>
        ),
      )}
      <span
        className="tab-indicator"
        data-sliding-indicator=""
        aria-hidden="true"
      />
    </div>
  );
}

/** Group related information in the shared card surface.
 * @param props Card children and optional className.
 * @returns Rendered article card.
 */
export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <article className={`phase2-card ${className}`.trim()}>{children}</article>
  );
}

/** Present compact label/value pairs without a card for every field.
 * @param props Label and value entries.
 * @returns Rendered definition list.
 */
export function InfoRows({
  items,
}: {
  items: { label: string; value: ReactNode }[];
}): JSX.Element {
  return (
    <dl className="info-rows">
      {items.map(
        /** Renders one label/value definition pair. @param item Entry data. @returns Definition row. */ (
          item,
        ) => (
          <div key={item.label}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

/** Group related actions with stable wrapping on narrow screens.
 * @param props Action button children and optional className.
 * @returns Rendered actions container.
 */
export function Actions({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return <div className={`phase2-actions ${className}`.trim()}>{children}</div>;
}
