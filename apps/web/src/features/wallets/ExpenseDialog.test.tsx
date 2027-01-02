/**
 * Purpose: Verify the quick transaction dialog defaults to the Vietnamese business date at 01:30 UTC+7, when the UTC calendar date is still the previous day.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from '../../app/workspace-context';
import { ExpenseDialog } from './ExpenseDialog';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 2026-11-24 01:30 UTC+7, still 2026-11-23 in UTC. */
const EARLY_MORNING_UTC = '2026-11-23T18:30:00Z';
/** 2026-12-01 01:30 UTC+7, still 2026-11-30 in UTC. */
const MONTH_ROLLOVER_UTC = '2026-11-30T18:30:00Z';

/** Rejects any command the test does not expect.
 * @returns Never resolves.
 */
async function unexpected(): Promise<never> {
  throw new Error('Unexpected');
}

/** Provides only the commands the dialog reads from the workspace; none of them runs in these tests.
 * @returns Partial workspace context value.
 */
function buildWorkspaceValue(): WorkspaceContextValue {
  return {
    recordQuickExpense: unexpected,
    dispatchFinance: unexpected,
  } as unknown as WorkspaceContextValue;
}

describe(
  'ExpenseDialog default date at 01:30 UTC+7',
  /** Groups early-morning default date tests. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(
      /** Creates an isolated DOM mount container before each test. @returns No value. */ () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts the dialog and restores real timers. @returns No value. */ () => {
        act(
          /** Unmounts the rendered dialog tree. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
        vi.useRealTimers();
      },
    );

    /** Renders the dialog at an exact instant and reads its date input.
     * @param instant Exact instant with a Z suffix.
     * @returns The date input of the open dialog.
     */
    async function renderDateInput(instant: string): Promise<HTMLInputElement> {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(instant));
      await act(
        /** Renders the dialog on the capped ledger fixture. @returns Promise settling after render. */ async () => {
          root.render(
            <WorkspaceContext value={buildWorkspaceValue()}>
              <ExpenseDialog
                state={createPhase2Ledger()}
                onClose={
                  /** Ignores close requests. @returns No value. */ () =>
                    undefined
                }
                onSuccess={
                  /** Ignores success notices. @returns No value. */ () =>
                    undefined
                }
              />
            </WorkspaceContext>,
          );
          await Promise.resolve();
        },
      );
      const input =
        document.body.querySelector<HTMLInputElement>('input[name="date"]');
      expect(input).not.toBeNull();
      return input!;
    }

    it(
      'selects the disabled source placeholder when no wallet is available',
      /** Verifies the empty manual-source select in the quick transaction dialog. @returns No value. */ () => {
        const ledger = createPhase2Ledger();
        ledger.sources = [];
        ledger.transactions = [];
        act(
          /** Renders the quick transaction dialog. @returns No value. */ () =>
            root.render(
              <WorkspaceContext value={buildWorkspaceValue()}>
                <ExpenseDialog
                  state={ledger}
                  onClose={vi.fn()}
                  onSuccess={vi.fn()}
                />
              </WorkspaceContext>,
            ),
        );
        const select = document.querySelector<HTMLSelectElement>('#sourceId')!;
        expect(select.options).toHaveLength(1);
        expect(select.options[0]!.textContent).toBe(
          'Chưa có ví nguồn, hãy tạo ví trước',
        );
        expect(select.options[0]!.disabled).toBe(true);
        expect(select.options[0]!.selected).toBe(true);
      },
    );

    it(
      'saves an expense when no purpose is chosen',
      /** Verifies the purpose is optional in the quick dialog. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        const recordQuickExpense = vi.fn().mockResolvedValue(ledger);
        const onSuccess = vi.fn();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(EARLY_MORNING_UTC));
        await act(
          /** Renders the quick transaction dialog. @returns Promise settling after render. */ async () =>
            root.render(
              <WorkspaceContext
                value={{ ...buildWorkspaceValue(), recordQuickExpense }}
              >
                <ExpenseDialog
                  state={ledger}
                  onClose={vi.fn()}
                  onSuccess={onSuccess}
                />
              </WorkspaceContext>,
            ),
        );
        const target = document.querySelector<HTMLSelectElement>('#target')!;
        expect(target.value).toBe('');
        expect(target.options[0]!.textContent).toBe('Không chọn mục đích');
        const amount = document.querySelector<HTMLInputElement>('#amount')!;
        await act(
          /** Enters an amount. @returns Promise settling after the update. */ async () => {
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              'value',
            )!.set!.call(amount, '1000');
            amount.dispatchEvent(new Event('input', { bubbles: true }));
          },
        );
        await act(
          /** Submits the form. @returns Promise settling after the save. */ async () => {
            amount
              .closest('form')!
              .dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
              );
          },
        );
        expect(recordQuickExpense).toHaveBeenCalledWith(
          expect.objectContaining({ amount: 1000, purposeId: '' }),
        );
        expect(onSuccess).toHaveBeenCalledOnce();
      },
    );

    it(
      'ignores a non-string initialGoalId such as a click event and saves an unclassified expense',
      /** Guards against click events leaking into initialGoalId and blocking unclassified expenses. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        const recordQuickExpense = vi.fn().mockResolvedValue(ledger);
        const onSuccess = vi.fn();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(EARLY_MORNING_UTC));
        await act(
          /** Renders ExpenseDialog with a synthetic event object passed as initialGoalId. @returns Promise settling after render. */ async () =>
            root.render(
              <WorkspaceContext
                value={{ ...buildWorkspaceValue(), recordQuickExpense }}
              >
                <ExpenseDialog
                  state={ledger}
                  initialGoalId={{ type: 'click' } as unknown as string}
                  onClose={vi.fn()}
                  onSuccess={onSuccess}
                />
              </WorkspaceContext>,
            ),
        );
        const target = document.querySelector<HTMLSelectElement>('#target')!;
        expect(target.value).toBe('');
        expect(target.options[0]!.textContent).toBe('Không chọn mục đích');
        const amount = document.querySelector<HTMLInputElement>('#amount')!;
        await act(
          /** Enters a 50,000 VND amount. @returns Promise settling after the update. */ async () => {
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              'value',
            )!.set!.call(amount, '50000');
            amount.dispatchEvent(new Event('input', { bubbles: true }));
          },
        );
        await act(
          /** Submits the unclassified expense form. @returns Promise settling after the save. */ async () => {
            amount
              .closest('form')!
              .dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
              );
          },
        );
        expect(document.body.textContent).not.toContain(
          'Mục đích đã chọn không còn hoạt động',
        );
        expect(recordQuickExpense).toHaveBeenCalledWith(
          expect.objectContaining({ amount: 50000, purposeId: '' }),
        );
        expect(onSuccess).toHaveBeenCalledOnce();
      },
    );

    it(
      'pre-fills the Vietnamese date and caps the picker at it, not at the previous UTC day',
      /** Verifies the default value and the latest selectable date. @returns Promise settling after assertions. */ async () => {
        const input = await renderDateInput(EARLY_MORNING_UTC);

        expect(input.value).toBe('2026-11-24');
        expect(input.max).toBe('2026-11-24');
      },
    );

    it(
      'pre-fills the first day of the next month when 01:30 UTC+7 crosses a month boundary',
      /** Verifies the month rollover default. @returns Promise settling after assertions. */ async () => {
        const input = await renderDateInput(MONTH_ROLLOVER_UTC);

        expect(input.value).toBe('2026-12-01');
        expect(input.max).toBe('2026-12-01');
      },
    );
  },
);
