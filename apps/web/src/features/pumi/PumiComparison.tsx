/** Purpose: Render editable per-turn comparison supporting both backend API mode and local sandbox mode. */
import { useId, useState, type JSX } from 'react';
import { comparePumiAssistant } from '../../app/adapters/http/pumi-api';
import { apiMode } from '../../app/data/api-client';
import type { LedgerState } from '../../app/models/index';
import type { PumiComparisonState } from './pumi-chat-context';
import { comparePumi, type PumiResult } from '../../app/domain/phase2-pumi';

/** Compare edited ranges using the backend Pumi endpoint in API mode or shared selectors in sandbox mode.
 * @param props Current ledger, comparison range state, change handler and optional auth token/usage callback.
 * @returns Comparison controls.
 */
export function PumiComparison({
  ledger,
  result,
  state,
  onChange,
  token = '',
  onUsageUpdate,
}: {
  ledger: LedgerState;
  result: Extract<PumiResult, { kind: 'compare' }>;
  state: PumiComparisonState;
  onChange: (patch: Partial<PumiComparisonState>) => void;
  token?: string;
  onUsageUpdate?: (count: number) => void;
}): JSX.Element {
  const prefix = useId();
  const [busy, setBusy] = useState(false);
  const { first, second, comparisonPurpose, comparison, error } = state;

  /** Executes the two-period comparison on backend (API mode) or local selectors (sandbox mode).
   * @returns Promise that settles after updating comparison output.
   */
  async function runComparison(): Promise<void> {
    if (busy) return;
    if (apiMode) {
      const requestId = state.requestId ?? crypto.randomUUID();
      if (!state.requestId) {
        onChange({ requestId });
      }
      setBusy(true);
      try {
        const response = await comparePumiAssistant(token, requestId, {
          firstFrom: first.from,
          firstTo: first.to,
          secondFrom: second.from,
          secondTo: second.to,
          purposeWalletId: comparisonPurpose || null,
        });
        onUsageUpdate?.(response.usageToday);
        onChange({
          requestId,
          comparison: response.message,
          error: '',
        });
      } catch (caught) {
        onChange({
          requestId,
          error:
            caught instanceof Error
              ? caught.message
              : 'Chưa so sánh được hai khoảng ngày.',
          comparison: '',
        });
      } finally {
        setBusy(false);
      }
      return;
    }

    try {
      onChange({
        comparison: comparePumi(
          ledger,
          first,
          second,
          comparisonPurpose || undefined,
        ),
        error: '',
      });
    } catch (caught) {
      onChange({
        error:
          caught instanceof Error ? caught.message : 'Khoảng ngày không hợp lệ',
        comparison: '',
      });
    }
  }

  return (
    <div>
      {error && <p role="alert">{error}</p>}
      {result.kind === 'compare' && (
        <>
          <div className="phase2-grid">
            <div>
              <label htmlFor={`${prefix}-first-from`}>Kỳ đầu từ</label>
              <input
                id={`${prefix}-first-from`}
                type="date"
                value={first.from}
                onChange={
                  /** Change first start. @param event Input event. @returns No value. */ (
                    event,
                  ) =>
                    onChange({
                      first: { ...first, from: event.target.value },
                      comparison: '',
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
              <label htmlFor={`${prefix}-first-to`}>Đến</label>
              <input
                id={`${prefix}-first-to`}
                type="date"
                value={first.to}
                onChange={
                  /** Change first end. @param event Input event. @returns No value. */ (
                    event,
                  ) =>
                    onChange({
                      first: { ...first, to: event.target.value },
                      comparison: '',
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
            </div>
            <div>
              <label htmlFor={`${prefix}-second-from`}>Kỳ sau từ</label>
              <input
                id={`${prefix}-second-from`}
                type="date"
                value={second.from}
                onChange={
                  /** Change second start. @param event Input event. @returns No value. */ (
                    event,
                  ) =>
                    onChange({
                      second: { ...second, from: event.target.value },
                      comparison: '',
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
              <label htmlFor={`${prefix}-second-to`}>Đến</label>
              <input
                id={`${prefix}-second-to`}
                type="date"
                value={second.to}
                onChange={
                  /** Change second end. @param event Input event. @returns No value. */ (
                    event,
                  ) =>
                    onChange({
                      second: { ...second, to: event.target.value },
                      comparison: '',
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
            </div>
          </div>
          <label htmlFor={`${prefix}-comparison-purpose`}>
            Mục đích so sánh
          </label>
          <select
            id={`${prefix}-comparison-purpose`}
            value={comparisonPurpose}
            onChange={
              /** Select a real category for both ranges. @param event Category selection. @returns Nothing. */ (
                event,
              ) => {
                onChange({
                  comparisonPurpose: event.target.value,
                  comparison: '',
                  error: '',
                  requestId: crypto.randomUUID(),
                });
              }
            }
          >
            <option value="">Tất cả khoản chi</option>
            {ledger.purposes
              .filter(
                /** Offer existing expense categories. @param item Owner purpose. @returns Eligibility. */ (
                  item,
                ) => item.kind === 'expense',
              )
              .map(
                /** Render a category filter. @param item Owner purpose. @returns Option. */ (
                  item,
                ) => (
                  <option key={item.id} value={item.id}>
                    {item.status === 'deleted' ? 'Ví đã xóa' : item.name}
                  </option>
                ),
              )}
          </select>
          <button
            className="button-primary"
            disabled={busy}
            onClick={
              /** Recalculate edited ranges from backend or current ledger. @returns No value. */ () => {
                void runComparison();
              }
            }
          >
            {busy ? 'Đang so sánh…' : 'So sánh'}
          </button>
          {comparison && <p>{comparison}</p>}
        </>
      )}
    </div>
  );
}
