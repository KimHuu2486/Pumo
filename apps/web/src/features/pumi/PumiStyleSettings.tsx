/** Purpose: Let the user pick how Pumi talks from fixed options. */
import { useEffect, useState, type JSX } from 'react';
import {
  fetchPumiStyle,
  savePumiStyle,
  type ApiPumiStyleDto,
} from '../../app/adapters/http/pumi-api';

const CHOICES = [
  {
    key: 'address',
    label: 'Xưng hô',
    options: [
      ['minh-ban', 'Mình và bạn'],
      ['to-cau', 'Tớ và cậu'],
    ],
  },
  {
    key: 'length',
    label: 'Độ dài',
    options: [
      ['short', 'Ngắn'],
      ['medium', 'Vừa'],
      ['detailed', 'Chi tiết'],
    ],
  },
  {
    key: 'nudge',
    label: 'Nhắc nhở',
    options: [
      ['gentle', 'Nhẹ nhàng'],
      ['direct', 'Thẳng thắn'],
    ],
  },
] as const;

/** Show the saved choices and save each change at once.
 * @param props Session token.
 * @returns A collapsed settings group, or nothing when Pumi cannot follow a style.
 */
export function PumiStyleSettings({
  token,
}: {
  token: string;
}): JSX.Element | null {
  const [style, setStyle] = useState<ApiPumiStyleDto>();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(
    /** Read the owner's choices and discard superseded reads. @returns Request cleanup. */ () => {
      let current = true;
      /** Keep the chat usable when settings are unavailable. @returns Completion. */
      async function load(): Promise<void> {
        try {
          const settings = await fetchPumiStyle(token);
          if (current) setStyle(settings.enabled ? settings.style : undefined);
        } catch {
          if (current) setStyle(undefined);
        }
      }
      void load();
      return /** Ignore results after cleanup. @returns Nothing. */ () => {
        current = false;
      };
    },
    [token],
  );

  if (!style) return null;

  /** Save one change and restore the previous choices on failure.
   * @param change Changed field.
   * @returns Completion.
   */
  async function save(change: Partial<ApiPumiStyleDto>): Promise<void> {
    const previous = style!;
    const next = { ...previous, ...change };
    setStyle(next);
    setSaving(true);
    setStatus('');
    try {
      await savePumiStyle(token, next);
      setStatus('Đã lưu. Pumi dùng từ câu trả lời sau.');
    } catch {
      setStyle(previous);
      setStatus('Chưa lưu được. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="pumi-style">
      <summary>Giọng văn của Pumi</summary>
      {CHOICES.map(
        /** Render one group of fixed options. @param choice Setting. @returns Labelled select. */ (
          choice,
        ) => (
          <label key={choice.key}>
            {choice.label}
            <select
              value={style[choice.key]}
              disabled={saving}
              onChange={
                /** Save the selected code. @param event Change event. @returns Nothing. */ (
                  event,
                ) => void save({ [choice.key]: event.target.value })
              }
            >
              {choice.options.map(
                /** Render one option. @param option Code and label. @returns Option element. */ ([
                  value,
                  label,
                ]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
        ),
      )}
      <label>
        Dùng emoji
        <input
          type="checkbox"
          checked={style.emoji}
          disabled={saving}
          onChange={
            /** Save the emoji choice. @param event Change event. @returns Nothing. */ (
              event,
            ) => void save({ emoji: event.target.checked })
          }
        />
      </label>
      <p role="status">{status}</p>
    </details>
  );
}
