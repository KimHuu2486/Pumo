/** Purpose: Share page headers, single-row accessible tabs, cards, info rows and action bars across features. */
import { useRef } from 'react';
import type { JSX, KeyboardEvent, ReactNode } from 'react';

interface HeaderProps {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}

/** Render one aligned page title, optional subtitle and primary/secondary header actions.
 * @returns Rendered interface.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  children,
}: HeaderProps): JSX.Element {
  return (
    <header className="feature-page-header">
      <div className="feature-header-copy">
        <h1>{title}</h1>
        {subtitle && <p className="feature-header-subtitle">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="feature-header-actions">{actions}</div>}
    </header>
  );
}

export interface TabItem {
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  id?: string;
  badge?: number | string;
}

/** Render single-row route navigation tabs or keyboard-accessible local view tabs.
 * @returns Rendered interface.
 */
export function Tabs({
  items,
  label,
}: {
  items: TabItem[];
  label: string;
}): JSX.Element {
  const listRef = useRef<HTMLDivElement>(null);
  const local = items.every(
    /** Checks the condition for this entry. @param item Current item in the collection. @returns Whether the condition holds. */ (
      item,
    ) => !item.href,
  );

  /** Handles tab key down.
   * @param event Event dispatched by the current control.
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
    return (
      <nav className="phase2-tabs feature-tabs" aria-label={label}>
        {items.map(
          /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
            item,
          ) => (
            <a
              key={item.id ?? item.label}
              href={item.href}
              className={item.active ? 'active' : ''}
              aria-current={item.active ? 'page' : undefined}
            >
              <span>{item.label}</span>
              {item.badge !== undefined && Number(item.badge) > 0 && (
                <span className="tab-badge">{item.badge}</span>
              )}
            </a>
          ),
        )}
      </nav>
    );
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      className="phase2-tabs feature-tabs"
      onKeyDown={handleTabKeyDown}
    >
      {items.map(
        /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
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
              /** Handles activation of this control. @param event Event dispatched by the current control. @returns No value. */ (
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
    </div>
  );
}

/** Group related information in the shared card surface.
 * @returns Rendered interface.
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
 * @returns Rendered interface.
 */
export function InfoRows({
  items,
}: {
  items: { label: string; value: ReactNode }[];
}): JSX.Element {
  return (
    <dl className="info-rows">
      {items.map(
        /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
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
 * @returns Rendered interface.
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
