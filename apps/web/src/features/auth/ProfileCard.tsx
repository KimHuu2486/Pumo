/** Purpose: Render and edit user account profile metadata including display name, optional phone and sandbox avatar preview. */
import { useState, type ChangeEvent, type FormEvent, type JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import type {
  AccountCommand,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import type { LocalAccount } from '../../app/models/index';
import avatar from '../../assets/avatar.png';
import { InfoRows } from '../../components/FeatureUI';
import { Field } from '../../components/FormField';

interface ProfileCardProps {
  account: LocalAccount;
  pending: boolean;
  onRunCommand: (command: AccountCommand) => Promise<AccountResult | null>;
  onError: (message: string) => void;
}

/** Displays profile summary information and an inline profile editor with safe FileReader avatar updates.
 * @param props Current account, busy state and command runner.
 * @returns Profile card element.
 */
export function ProfileCard({
  account,
  pending,
  onRunCommand,
  onError,
}: ProfileCardProps): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    name: account.name,
    phone: account.phone ?? '',
    avatar: account.avatar,
  });

  /** Validates and reads a supported avatar file into draft state using a functional updater.
   * @param event Selected browser file event.
   * @returns No value.
   */
  function readAvatar(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (!file) return;
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 131072
    ) {
      onError('Ảnh phải là JPG, PNG hoặc WebP, tối đa 128 KiB.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload =
      /** Previews uploaded image without overwriting concurrent text edits. @returns No value. */ () => {
        const result = reader.result;
        if (typeof result === 'string') {
          setDraft(
            /** Merges the new avatar data URL onto the latest draft state. @param prev Latest draft values. @returns Updated draft. */ (
              prev,
            ) => ({ ...prev, avatar: result }),
          );
          onError('');
        }
      };
    reader.onerror =
      /** Shows an unreadable upload error. @returns No value. */ () =>
        onError('Không đọc được ảnh. Vui lòng chọn lại.');
    reader.readAsDataURL(file);
  }

  /** Submits the current profile draft to the identity gateway.
   * @param event Form submission event.
   * @returns Promise settling after update completes.
   */
  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const result = await onRunCommand({
      type: 'account.updateProfile',
      ...draft,
    });
    if (result && !result.error) setEditing(false);
  }

  /** Resets unsaved profile edits back to the persisted account values.
   * @returns No value.
   */
  function cancelProfile(): void {
    setDraft({
      name: account.name,
      phone: account.phone ?? '',
      avatar: account.avatar,
    });
    setEditing(false);
    onError('');
  }

  return (
    <div className="phase2-card profile-card">
      {editing && <h2>Hồ sơ cá nhân</h2>}
      {editing ? (
        <form className="phase2-form" onSubmit={saveProfile}>
          {draft.avatar && (
            <img
              className="phase2-avatar"
              src={draft.avatar}
              alt="Ảnh hồ sơ xem trước"
            />
          )}
          <div className="account-profile-fields">
            <Field id="profile-name" label="Tên hiển thị">
              <input
                id="profile-name"
                required
                maxLength={80}
                value={draft.name}
                onChange={
                  /** Updates draft display name. @param event Input change event. @returns No value. */ (
                    event,
                  ) => {
                    const value = event.target.value;
                    setDraft(
                      /** Applies name update to latest draft. @param prev Latest draft. @returns Updated draft. */ (
                        prev,
                      ) => ({ ...prev, name: value }),
                    );
                  }
                }
              />
            </Field>
            {!apiMode && (
              <Field id="profile-phone" label="Điện thoại (không bắt buộc)">
                <input
                  id="profile-phone"
                  type="tel"
                  maxLength={20}
                  value={draft.phone}
                  onChange={
                    /** Updates draft optional phone number. @param event Input change event. @returns No value. */ (
                      event,
                    ) => {
                      const value = event.target.value;
                      setDraft(
                        /** Applies phone update to latest draft. @param prev Latest draft. @returns Updated draft. */ (
                          prev,
                        ) => ({ ...prev, phone: value }),
                      );
                    }
                  }
                />
              </Field>
            )}
          </div>
          {!apiMode && (
            <Field
              id="profile-avatar"
              label="Ảnh hồ sơ — JPG, PNG, WebP; tối đa 128 KiB"
            >
              <input
                id="profile-avatar"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={readAvatar}
              />
            </Field>
          )}
          {!apiMode && draft.avatar && (
            <button
              className="secondary"
              type="button"
              onClick={
                /** Clears preview avatar from draft. @returns No value. */ () =>
                  setDraft(
                    /** Clears avatar field on latest draft. @param prev Latest draft. @returns Updated draft. */ (
                      prev,
                    ) => ({ ...prev, avatar: undefined }),
                  )
              }
            >
              Bỏ ảnh
            </button>
          )}
          <div className="dialog-actions">
            <button
              className="secondary"
              type="button"
              disabled={pending}
              onClick={cancelProfile}
            >
              Hủy
            </button>
            <button className="primary" disabled={pending}>
              Lưu hồ sơ
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="profile-heading">
            <img
              className="phase2-avatar"
              src={account.avatar || avatar}
              alt="Ảnh hồ sơ"
            />
            <div>
              <h2>{account.name}</h2>
            </div>{' '}
            <button
              className="secondary"
              onClick={
                /** Opens profile editing form seeded from persisted values. @returns No value. */ () => {
                  cancelProfile();
                  setEditing(true);
                }
              }
            >
              Chỉnh sửa hồ sơ
            </button>
          </div>
          <InfoRows
            items={[
              { label: 'Email', value: account.email },
              ...(!apiMode
                ? [{ label: 'Điện thoại', value: account.phone || 'Chưa có' }]
                : []),
              { label: 'Ngôn ngữ', value: 'Tiếng Việt' },
              { label: 'Tiền tệ', value: 'VND' },
            ]}
          />
        </>
      )}
    </div>
  );
}
