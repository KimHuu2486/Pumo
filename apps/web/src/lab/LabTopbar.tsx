/** Purpose: Navigate the Lab reader independently of Pumo's hash router. */
import { type JSX } from 'react';
import { useUiPreferences } from '../app/platform/ui-preferences';

const views = {
  api: 'API Reference',
  docs: 'Kiến trúc',
} as const;
export type LabView = keyof typeof views;
interface Props {
  view: LabView;
  onView: (view: LabView | 'app') => void;
  onReset: () => void;
  resetting: boolean;
  expanded: boolean;
  onToggleDock: () => void;
  mobileApp: boolean;
}

const themes = [
  [
    'light',
    'Sáng',
    'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  ],
  ['warm', 'Giấy ấm', 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14'],
  ['dark', 'Tối', 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z'],
] as const;

/** Render compact palette and workspace controls. @param props Current selection and handlers. @returns Responsive toolbar. */
export function LabTopbar(props: Props): JSX.Element {
  const { view, onView, mobileApp } = props;
  const { resolvedTheme, setTheme } = useUiPreferences();
  const toggleLabel = props.expanded ? 'Xem cạnh ứng dụng' : 'Mở rộng tài liệu';
  return (
    <header className="pumo-lab-topbar">
      <strong className="lab-logo">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m12 2 10 5-10 5L2 7z" fill="var(--brand-soft)" />
          <path d="m2 12 10 5 10-5M2 17l10 5 10-5" />
        </svg>
        Pumo Lab
      </strong>
      <nav className="lab-segments lab-modes" aria-label="Chế độ Lab">
        <button
          className="lab-app-mode"
          aria-pressed={mobileApp}
          onClick={
            /** Show the application on phones. @returns Nothing. */ () =>
              onView('app')
          }
        >
          Ứng dụng
        </button>
        {(Object.keys(views) as LabView[]).map(
          /** Render a mode. @param mode View key. @returns Mode control. */ (
            mode,
          ) => (
            <button
              key={mode}
              aria-pressed={mode === view && !mobileApp}
              onClick={/** Select view. @returns Nothing. */ () => onView(mode)}
            >
              {views[mode]}
            </button>
          ),
        )}
      </nav>
      <div
        className="lab-segments lab-themes"
        role="group"
        aria-label="Giao diện"
      >
        {themes.map(
          /** Render a palette. @returns Named swatch. */ ([
            key,
            name,
            path,
          ]) => (
            <button
              key={key}
              aria-pressed={key === resolvedTheme}
              title={name}
              aria-label={name}
              onClick={
                /** Apply palette. @returns Nothing. */ () => setTheme(key)
              }
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={path} />
              </svg>
              <span>{name}</span>
            </button>
          ),
        )}
      </div>
      <button
        className="lab-reset"
        onClick={props.onReset}
        disabled={props.resetting}
      >
        <span aria-hidden="true">↺</span> Đặt lại
      </button>
      <button
        className="lab-more"
        popoverTarget="lab-links"
        aria-label="Liên kết ngoài"
      >
        •••
      </button>
      <div id="lab-links" popover="auto">
        <ExternalLinks />
      </div>
      <ExternalLinks />
      <button
        className="lab-dock-toggle"
        aria-label={toggleLabel}
        title={toggleLabel}
        aria-expanded={props.expanded}
        onClick={props.onToggleDock}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <rect x="2" y="3" width="16" height="14" rx="2" />
          <path d="M12 3v14" />
        </svg>
      </button>
    </header>
  );
}

/** Share links between desktop navigation and the phone popover. @returns Project resources. */
function ExternalLinks() {
  return (
    <div className="lab-external">
      <a
        href="https://github.com/KimHuu2486/Pumo"
        target="_blank"
        rel="noreferrer"
      >
        GitHub ↗
      </a>
      <a href="https://about.pumo.uk" target="_blank" rel="noreferrer">
        about.pumo.uk ↗
      </a>
    </div>
  );
}
