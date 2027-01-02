/** Purpose: Render editable per-turn comparison supporting both backend API mode and local sandbox mode. */
import { TargetOptions } from '../../components/TargetOptions';
import { useId, useState, type JSX } from 'react';
import { comparePumiAssistant } from '../../app/adapters/http/pumi-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import { formatDate } from '../../app/domain/dates';
import type { LedgerState } from '../../app/models/index';
import { Field } from '../../components/FormField';
import type { PumiComparisonState } from './pumi-chat-context';
import { PumiReply } from './PumiReply';
import { PumiVisual } from './PumiVisual';
import {
  buildLocalCompareFacts,
  formatCompareFromPayload,
  type PumiResult,
} from '../../app/domain/phase2-pumi';
import { checkedMessage } from './pumi-message-check';

/** Builds a stable cache key for a comparison range and wallet scope.
 * @param first First date range.
 * @param second Second date range.
 * @param source Source wallet ID or empty string.
 * @param purpose Purpose wallet ID or empty string.
 * @returns Composite comparison key.
 */
function comparisonScopeKey(
  first: { from: string; to: string },
  second: { from: string; to: string },
  source: string,
  purpose: string,
): string {
  return `${first.from}|${first.to}|${second.from}|${second.to}|${source}|${purpose}`;
}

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
  onUnauthorized,
}: {
  ledger: LedgerState;
  result: Extract<PumiResult, { kind: 'compare' }>;
  state: PumiComparisonState;
  onChange: (patch: Partial<PumiComparisonState>) => void;
  token?: string;
  onUsageUpdate?: (count: number) => void;
  onUnauthorized?: () => void;
}): JSX.Element {
  const prefix = useId();
  const [busy, setBusy] = useState(false);
  const { first, second, comparison, error } = state;
  const comparisonPurpose = state.comparisonPurpose ?? result.purposeId ?? '';
  const comparisonSource = state.comparisonSource ?? result.sourceId ?? '';

  const currentKey = comparisonScopeKey(
    first,
    second,
    comparisonSource,
    comparisonPurpose,
  );
  const displayedKey = state.compareFacts
    ? comparisonScopeKey(
        {
          from: state.compareFacts.firstFrom,
          to: state.compareFacts.firstTo,
        },
        {
          from: state.compareFacts.secondFrom,
          to: state.compareFacts.secondTo,
        },
        state.compareFacts.sourceWalletId ?? '',
        state.compareFacts.purposeWalletId ?? '',
      )
    : state.executedKey;
  const isUnchanged = Boolean(
    displayedKey &&
    displayedKey === currentKey &&
    (comparison || state.compareFacts),
  );

  /** Executes the two-period comparison on backend (API mode) or local selectors (sandbox mode).
   * @returns Promise that settles after updating comparison output.
   */
  async function runComparison(): Promise<void> {
    if (busy || isUnchanged) return;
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
          sourceWalletId: comparisonSource || null,
          purposeWalletId: comparisonPurpose || null,
        });
        onUsageUpdate?.(response.usageToday);
        onChange({
          requestId,
          executedKey: currentKey,
          comparison:
            checkedMessage(response) ||
            (response.compare
              ? formatCompareFromPayload(response.compare)
              : ''),
          scopeLabel: response.compare?.scopeLabel ?? state.scopeLabel,
          compareFacts: response.compare ?? undefined,
          visual: response.visual ?? undefined,
          error: '',
        });
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) {
          onUnauthorized?.();
          return;
        }
        onChange({
          requestId,
          error:
            caught instanceof Error
              ? caught.message
              : 'Chưa so sánh được hai khoảng ngày.',
        });
      } finally {
        setBusy(false);
      }
      return;
    }

    try {
      const facts = buildLocalCompareFacts(
        ledger,
        first,
        second,
        comparisonPurpose || undefined,
        comparisonSource || undefined,
      );
      onChange({
        executedKey: currentKey,
        comparison: formatCompareFromPayload(facts),
        compareFacts: facts,
        scopeLabel: facts.scopeLabel,
        error: '',
      });
    } catch (caught) {
      onChange({
        error:
          caught instanceof Error ? caught.message : 'Khoảng ngày không hợp lệ',
      });
    }
  }

  return (
    <div className="pumi-compare-form">
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {result.kind === 'compare' && (
        <>
          <div className="phase2-fields">
            <Field label="Kỳ đầu từ" id={`${prefix}-first-from`}>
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
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
            </Field>
            <Field label="Đến" id={`${prefix}-first-to`}>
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
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
            </Field>
            <Field label="Kỳ sau từ" id={`${prefix}-second-from`}>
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
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
            </Field>
            <Field label="Đến" id={`${prefix}-second-to`}>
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
                      error: '',
                      requestId: crypto.randomUUID(),
                    })
                }
              />
            </Field>
          </div>
          <Field label="Nguồn so sánh" id={`${prefix}-comparison-source`}>
            <select
              id={`${prefix}-comparison-source`}
              value={comparisonSource}
              onChange={
                /** Select a real source wallet scope for both ranges. @param event Source selection. @returns Nothing. */ (
                  event,
                ) => {
                  onChange({
                    comparisonSource: event.target.value,
                    error: '',
                    requestId: crypto.randomUUID(),
                  });
                }
              }
            >
              <option value="">Tất cả ví nguồn</option>
              {ledger.sources
                .filter(
                  /** Offer existing source wallets. @param item Owner source wallet. @returns Eligibility. */ (
                    item,
                  ) => item.status !== 'deleted',
                )
                .map(
                  /** Render a source wallet filter. @param item Owner source wallet. @returns Option. */ (
                    item,
                  ) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ),
                )}
            </select>
          </Field>
          <Field label="Mục đích so sánh" id={`${prefix}-comparison-purpose`}>
            <select
              className="transaction-target"
              id={`${prefix}-comparison-purpose`}
              value={comparisonPurpose}
              onChange={
                /** Select a real category for both ranges. @param event Category selection. @returns Nothing. */ (
                  event,
                ) => {
                  onChange({
                    comparisonPurpose: event.target.value,
                    error: '',
                    requestId: crypto.randomUUID(),
                  });
                }
              }
            >
              <option value="">Tất cả khoản chi</option>
              <TargetOptions
                rawIds
                purposes={ledger.purposes
                  .filter(
                    /** Offer existing expense categories. @param item Owner purpose. @returns Eligibility. */ (
                      item,
                    ) => item.kind === 'expense',
                  )
                  .map(
                    /** Preserve the deleted wallet label. @param item Expense purpose. @returns Display choice. */ (
                      item,
                    ) =>
                      item.status === 'deleted'
                        ? { ...item, name: 'Ví đã xóa' }
                        : item,
                  )}
              />
            </select>
          </Field>
          <div className="dialog-actions">
            <button
              type="button"
              className="primary"
              disabled={busy || isUnchanged}
              onClick={
                /** Recalculate edited ranges from backend or current ledger. @returns No value. */ () => {
                  void runComparison();
                }
              }
            >
              {busy ? 'Đang so sánh…' : 'So sánh'}
            </button>
          </div>
          {comparison && <PumiReply text={comparison} />}
          {state.visual && <PumiVisual visual={state.visual} ledger={ledger} />}
          {state.compareFacts && (
            <section className="pumi-fact-card" aria-label="Dữ kiện so sánh">
              <div className="pumi-fact-kpis pumi-fact-kpis--triple">
                <div className="pumi-fact-kpi">
                  <span>
                    Kỳ đầu (
                    {formatDate(state.compareFacts.firstFrom).slice(0, 5)} –{' '}
                    {formatDate(state.compareFacts.firstTo).slice(0, 5)})
                  </span>
                  <strong>
                    {state.compareFacts.firstExpenseVnd.toLocaleString('vi-VN')}{' '}
                    ₫
                  </strong>
                </div>
                <div className="pumi-fact-kpi">
                  <span>
                    Kỳ sau (
                    {formatDate(state.compareFacts.secondFrom).slice(0, 5)} –{' '}
                    {formatDate(state.compareFacts.secondTo).slice(0, 5)})
                  </span>
                  <strong>
                    {state.compareFacts.secondExpenseVnd.toLocaleString(
                      'vi-VN',
                    )}{' '}
                    ₫
                  </strong>
                </div>
                <div
                  className="pumi-fact-kpi"
                  data-tone={
                    state.compareFacts.differenceVnd > 0
                      ? 'over'
                      : state.compareFacts.differenceVnd < 0
                        ? 'income'
                        : 'muted'
                  }
                >
                  <span>Chênh lệch</span>
                  <strong>
                    {state.compareFacts.differenceVnd > 0 ? '+' : ''}
                    {state.compareFacts.differenceVnd.toLocaleString('vi-VN')} ₫
                  </strong>
                  <small>
                    {!state.compareFacts.baseIsZero &&
                    state.compareFacts.changePercent !== null &&
                    state.compareFacts.changePercent !== undefined
                      ? `${state.compareFacts.changePercent > 0 ? '+' : ''}${state.compareFacts.changePercent.toFixed(1)}%`
                      : state.compareFacts.baseIsZero
                        ? 'Kỳ gốc bằng 0'
                        : 'Không đổi'}
                  </small>
                </div>
              </div>
              {state.compareFacts.contributions.length > 0 && (
                <ul className="pumi-fact-deltas">
                  {state.compareFacts.contributions.slice(0, 3).map(
                    /** Renders one category delta row. @param item Contribution DTO. @returns List item. */ (
                      item,
                    ) => (
                      <li key={item.groupKey}>
                        <span>{item.name}</span>
                        <strong
                          data-tone={
                            item.deltaVnd > 0
                              ? 'over'
                              : item.deltaVnd < 0
                                ? 'income'
                                : undefined
                          }
                        >
                          {item.deltaVnd > 0 ? '+' : ''}
                          {item.deltaVnd.toLocaleString('vi-VN')} ₫
                        </strong>
                      </li>
                    ),
                  )}
                </ul>
              )}
              <dl className="pumi-facts">
                <dt>Phạm vi</dt>
                <dd>{state.compareFacts.scopeLabel}</dd>
                {state.compareFacts.hasIncompleteData && (
                  <>
                    <dt>Trạng thái dữ liệu</dt>
                    <dd>
                      {state.compareFacts.incompleteReason ??
                        'Chưa đầy đủ (ví đang chờ đối soát)'}
                    </dd>
                  </>
                )}
              </dl>
            </section>
          )}
        </>
      )}
    </div>
  );
}
