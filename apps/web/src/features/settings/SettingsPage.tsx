/** Purpose: Present device appearance, Pumi and email preferences together. */
import type { JSX } from 'react';
import {
  DEFAULT_PUMI_LAUNCHER,
  useUiPreferences,
} from '../../app/platform/ui-preferences';
import { EmailPreferences } from './EmailPreferences';
import { TelegramPumiCard } from './TelegramPumiCard';
import { ZaloPumiCard } from './ZaloPumiCard';
import pumi from '../../assets/pumi-card.png';
import { InstallAppButton } from '../../components/InstallAppButton';
import { PageHeader } from '../../components/FeatureUI';
import { usePageChrome } from '../../components/page-chrome-context';

/** Render a labelled preference switch with an optional system hint.
 * @param props Visible label, system hint, saved state and change handler.
 * @returns A single settings row.
 */
function PreferenceSwitch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="settings-row"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={
        /** Toggle the stored preference. @returns Nothing. */ () =>
          onChange(!checked)
      }
    >
      <span className="settings-row-copy">
        {label}
        {hint && <span className="caption">{hint}</span>}
      </span>
      <span
        className={`settings-switch${checked ? ' is-on' : ''}`}
        aria-hidden="true"
      >
        <span className="settings-switch-thumb" />
      </span>
    </button>
  );
}

const themes = [
  { value: 'system', label: 'Theo hệ thống' },
  { value: 'light', label: 'Sáng' },
  { value: 'warm', label: 'Giấy ấm' },
  { value: 'dark', label: 'Tối' },
] as const;

/** Renders the Settings workspace.
 * @param props Signed-in account identity for sandbox email preferences.
 * @returns Settings page surface.
 */
export function SettingsPage({
  accountId,
}: {
  accountId: string;
}): JSX.Element {
  const {
    theme,
    uiMode,
    reducedMotion,
    systemReducedMotion,
    pumiLauncher,
    setTheme,
    setUiMode,
    setReducedMotion,
    setPumiLauncher,
  } = useUiPreferences();
  const pageChrome = usePageChrome();
  const mobile = pageChrome?.isMobile;
  const moved =
    pumiLauncher.side !== DEFAULT_PUMI_LAUNCHER.side ||
    pumiLauncher.y !== DEFAULT_PUMI_LAUNCHER.y;

  return (
    <section className="phase2-page settings-page">
      <PageHeader title="Cài đặt" />
      <div className="settings-layout">
        <div className="settings-device">
          <section className="settings-card">
            <h2 id="appearance-heading">Giao diện</h2>
            <div
              className="theme-choices"
              role="radiogroup"
              aria-labelledby="appearance-heading"
            >
              {themes.map(
                /** Show the theme preview with its radio control. @param option Theme option. @returns Selectable preview. */
                (option) => (
                  <label key={option.value}>
                    <input
                      className="sr-only"
                      type="radio"
                      name="theme"
                      value={option.value}
                      checked={theme === option.value}
                      onChange={
                        /** Set the appearance preference. @returns Nothing. */ () =>
                          setTheme(option.value)
                      }
                    />
                    <span
                      className="theme-preview"
                      data-palette={option.value}
                      aria-hidden="true"
                    >
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>{option.label}</span>
                  </label>
                ),
              )}
            </div>
            <div className="settings-mode-block">
              <span id="ui-mode-heading" className="settings-mode-label">
                Chế độ hiển thị
              </span>
              <div
                className="settings-mode-choices"
                role="radiogroup"
                aria-labelledby="ui-mode-heading"
              >
                {(
                  [
                    { value: 'full', label: 'Đầy đủ' },
                    { value: 'minimal', label: 'Tối giản' },
                  ] as const
                ).map(
                  /** Render one workspace display mode option. @param option Mode value and Vietnamese label. @returns Selectable mode radio label. */ (
                    option,
                  ) => (
                    <label key={option.value}>
                      <input
                        className="sr-only"
                        type="radio"
                        name="ui-mode"
                        value={option.value}
                        checked={uiMode === option.value}
                        onChange={
                          /** Apply selected display mode. @returns Nothing. */ () => {
                            if (
                              option.value === 'minimal' &&
                              pageChrome?.enterMinimal
                            ) {
                              pageChrome.enterMinimal();
                            } else {
                              setUiMode(option.value);
                            }
                          }
                        }
                      />
                      <span>{option.label}</span>
                    </label>
                  ),
                )}
              </div>
            </div>
            <PreferenceSwitch
              label="Giảm chuyển động"
              checked={reducedMotion}
              hint={
                systemReducedMotion && !reducedMotion
                  ? 'Đang bật theo hệ thống'
                  : undefined
              }
              onChange={setReducedMotion}
            />
            <InstallAppButton />
          </section>
          {!mobile && (
            <section className="settings-card pumi-settings">
              <div className="pumi-setting-heading">
                <img src={pumi} width="42" height="50" alt="" />
                <PreferenceSwitch
                  label="Nút Pumi nổi"
                  checked={pumiLauncher.visible}
                  onChange={
                    /** Toggle desktop launcher. @param visible Next state. @returns Nothing. */ (
                      visible,
                    ) => setPumiLauncher({ visible })
                  }
                />
              </div>
              {pumiLauncher.visible && (
                <>
                  <div className="launcher-position">
                    <span id="position-label">Vị trí</span>
                    <div
                      className="position-choices"
                      role="radiogroup"
                      aria-labelledby="position-label"
                    >
                      {(['left', 'right'] as const).map(
                        /** Set a docking edge. @param side Docking edge. @returns A side radio. */
                        (side) => (
                          <label key={side}>
                            <input
                              className="sr-only"
                              type="radio"
                              name="side"
                              checked={pumiLauncher.side === side}
                              onChange={
                                /** Move the launcher to the selected edge. @returns Nothing. */ () =>
                                  setPumiLauncher({ side })
                              }
                            />
                            <span>{side === 'left' ? 'Trái' : 'Phải'}</span>
                          </label>
                        ),
                      )}
                    </div>
                  </div>
                  {moved && (
                    <button
                      type="button"
                      className="subtle-button"
                      onClick={
                        /** Restore the initial position. @returns Nothing. */ () =>
                          setPumiLauncher(DEFAULT_PUMI_LAUNCHER)
                      }
                    >
                      Đặt lại vị trí
                    </button>
                  )}
                </>
              )}
            </section>
          )}
          <TelegramPumiCard key={`tg-${accountId}`} accountId={accountId} />
          <ZaloPumiCard key={accountId} accountId={accountId} />
        </div>
        <EmailPreferences key={accountId} accountId={accountId} />
      </div>
    </section>
  );
}
