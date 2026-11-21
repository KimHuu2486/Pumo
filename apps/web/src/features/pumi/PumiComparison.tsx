/** Purpose: Render editable per-turn comparison without replacing earlier conversation results. */
import { useId, type JSX } from 'react';
import type { LedgerState } from '../../app/models/index';
import type { PumiComparisonState } from './pumi-chat-context';
import { comparePumi, type PumiResult } from '../../app/domain/phase2-pumi';
/** Compare edited ranges using current owner ledger. @param props Current ledger and supported comparison. @returns Comparison controls. */
export function PumiComparison({
  ledger,
  result,
  state,
  onChange,
}: {
  ledger: LedgerState;
  result: Extract<PumiResult, { kind: 'compare' }>;
  state: PumiComparisonState;
  onChange: (patch: Partial<PumiComparisonState>) => void;
}): JSX.Element {
  const prefix = useId();
  const { first, second, comparisonPurpose, comparison, error } = state;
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
            onClick={
              /** Recalculate edited ranges from current ledger. @returns No value. */ () => {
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
                } catch (error) {
                  onChange({
                    error:
                      error instanceof Error
                        ? error.message
                        : 'Khoảng ngày không hợp lệ',
                    comparison: '',
                  });
                }
              }
            }
          >
            So sánh
          </button>
          {comparison && <p>{comparison}</p>}
        </>
      )}
    </div>
  );
}
