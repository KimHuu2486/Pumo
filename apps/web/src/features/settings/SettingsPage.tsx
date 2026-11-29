/** Purpose: Provide device-local appearance, reduced-motion controls and quick navigation to notification preferences. */
import { useId } from 'react';
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import {
  useUiPreferences,
  type ThemePreference,
} from '../../app/platform/ui-preferences';
import { PageHeader } from '../../components/FeatureUI';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  description: string;
}> = [
  {
    value: 'system',
    label: 'Theo hệ thống',
    description: 'Tự đổi theo giao diện thiết bị',
  },
  {
    value: 'light',
    label: 'Sáng',
    description: 'Nền sáng rõ nét',
  },
  {
    value: 'dark',
    label: 'Tối',
    description: 'Dịu mắt trong môi trường tối',
  },
];

/** Renders the device-local Settings workspace for theme, reduced motion and notification shortcuts.
 * @returns Settings page surface.
 */
export function SettingsPage(): JSX.Element {
  const {
    theme,
    resolvedTheme,
    reducedMotion,
    systemReducedMotion,
    pumiLauncher,
    setTheme,
    setReducedMotion,
    setPumiLauncher,
  } = useUiPreferences();
  const themeGroupId = useId();
  const motionSwitchId = useId();
  const launcherSwitchId = useId();

  const resolvedLabel = resolvedTheme === 'dark' ? 'Tối' : 'Sáng';

  return (
    <section className="phase2-page settings-page">
      <PageHeader title="Cài đặt" />

      <div className="phase2-card settings-card">
        <div className="settings-section-head">
          <h2 id={themeGroupId}>Giao diện</h2>
          <p className="caption">
            {theme === 'system'
              ? `Đang áp dụng: ${resolvedLabel} theo cài đặt thiết bị`
              : `Đang áp dụng: ${resolvedLabel} trên thiết bị này`}
          </p>
        </div>

        <fieldset
          className="theme-segmented"
          aria-labelledby={themeGroupId}
          role="radiogroup"
        >
          <legend className="sr-only">Chọn giao diện hiển thị</legend>
          {THEME_OPTIONS.map(
            /** Renders one theme choice inside the radio group. @param option Theme option metadata. @returns Theme radio card. */ (
              option,
            ) => {
              const selected = theme === option.value;
              return (
                <label
                  key={option.value}
                  className={`theme-option${selected ? ' is-selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="pumo-theme-preference"
                    value={option.value}
                    checked={selected}
                    onChange={
                      /** Applies the chosen theme immediately. @returns No value. */ () =>
                        setTheme(option.value)
                    }
                  />
                  <span className="theme-option-title">{option.label}</span>
                  <span className="caption">{option.description}</span>
                </label>
              );
            },
          )}
        </fieldset>
      </div>

      <div className="phase2-card settings-card">
        <div className="settings-row settings-row--toggle">
          <div className="settings-row-copy">
            <h2 id={motionSwitchId}>Giảm chuyển động</h2>
            <p className="caption">
              Tắt hiệu ứng mở hộp thoại, chuyển tab và cuộn mượt trên thiết bị
              này.
            </p>
            {systemReducedMotion && !reducedMotion && (
              <p className="caption settings-system-note">
                Thiết bị đang bật chế độ giảm chuyển động của hệ điều hành.
              </p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reducedMotion}
            aria-labelledby={motionSwitchId}
            className={`settings-switch${reducedMotion ? ' is-on' : ''}`}
            onClick={
              /** Toggles the device-local reduced-motion override. @returns No value. */ () =>
                setReducedMotion(!reducedMotion)
            }
          >
            <span className="settings-switch-thumb" aria-hidden="true" />
            <span className="sr-only">
              {reducedMotion ? 'Đang bật' : 'Đang tắt'}
            </span>
          </button>
        </div>
      </div>

      <div className="phase2-card settings-card">
        <div className="settings-row settings-row--toggle">
          <div className="settings-row-copy">
            <h2 id={launcherSwitchId}>Nút Pumi nổi</h2>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pumiLauncher.visible}
            aria-labelledby={launcherSwitchId}
            className={`settings-switch${pumiLauncher.visible ? ' is-on' : ''}`}
            onClick={
              /** Toggle floating Pumi launcher visibility. @returns Nothing. */ () =>
                setPumiLauncher({ visible: !pumiLauncher.visible })
            }
          >
            <span className="settings-switch-thumb" aria-hidden="true" />
            <span className="sr-only">
              {pumiLauncher.visible ? 'Đang hiện' : 'Đang ẩn'}
            </span>
          </button>
        </div>
        <div className="settings-launcher-controls">
          <div
            className="settings-side-group"
            role="group"
            aria-label="Vị trí nút Pumi nổi"
          >
            <button
              type="button"
              className={
                pumiLauncher.side === 'left'
                  ? 'primary compact-button'
                  : 'secondary compact-button'
              }
              aria-pressed={pumiLauncher.side === 'left'}
              onClick={
                /** Dock launcher on the left edge. @returns Nothing. */ () =>
                  setPumiLauncher({ side: 'left' })
              }
            >
              Trái
            </button>
            <button
              type="button"
              className={
                pumiLauncher.side === 'right'
                  ? 'primary compact-button'
                  : 'secondary compact-button'
              }
              aria-pressed={pumiLauncher.side === 'right'}
              onClick={
                /** Dock launcher on the right edge. @returns Nothing. */ () =>
                  setPumiLauncher({ side: 'right' })
              }
            >
              Phải
            </button>
          </div>
          <button
            type="button"
            className="secondary compact-button"
            onClick={
              /** Restore default launcher visibility and bottom-right position. @returns Nothing. */ () =>
                setPumiLauncher({ visible: true, side: 'right', y: 1 })
            }
          >
            Đặt lại vị trí
          </button>
        </div>
      </div>

      <div className="phase2-card settings-card">
        <div className="settings-row">
          <div className="settings-row-copy">
            <h2>Thông báo</h2>
            <p className="caption">
              {apiMode
                ? 'Xem hộp thư thông báo và tùy chỉnh mục nhận thêm qua email.'
                : 'Xem danh sách thông báo và trạng thái đã đọc trong ứng dụng.'}
            </p>
          </div>
          <a className="secondary" href="#/notifications">
            Mở thông báo →
          </a>
        </div>
      </div>
    </section>
  );
}
