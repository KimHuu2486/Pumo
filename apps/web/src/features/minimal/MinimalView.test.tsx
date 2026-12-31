/** Purpose: Verify MinimalView hero states, breakdown modal, pending alert row, exit toggle and Pumi quick-ask bar.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { LedgerState } from '../../app/models/index';
import { PumiPanelContext } from '../pumi/pumi-panel-context';
import { MinimalView } from './MinimalView';

/** Render MinimalView into a fresh container with an optional mocked Pumi panel controller.
 * @param ledger Ledger fixture to display.
 * @param overrides Optional callback overrides.
 * @returns Container element and unmount helper.
 */
function renderMinimal(
  ledger: LedgerState,
  overrides?: {
    onExitMinimal?: (targetPath?: string) => void;
    onExpense?: () => void;
    onOpenTransaction?: (id: string) => void;
    onOpenPendingQueue?: () => void;
    openPumi?: (
      prefill?: string,
      initialMode?: 'text' | 'receipt' | 'capture',
    ) => void;
  },
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onExitMinimal = overrides?.onExitMinimal ?? vi.fn();
  const onExpense = overrides?.onExpense ?? vi.fn();
  const onOpenTransaction = overrides?.onOpenTransaction ?? vi.fn();
  const onOpenPendingQueue = overrides?.onOpenPendingQueue ?? vi.fn();
  const openPumi = overrides?.openPumi ?? vi.fn();

  act(
    /** Mount MinimalView inside PumiPanelContext. @returns Nothing. */ () => {
      root.render(
        <PumiPanelContext.Provider
          value={{ open: openPumi, close: vi.fn(), isOpen: false }}
        >
          <MinimalView
            ledger={ledger}
            onExitMinimal={onExitMinimal}
            onExpense={onExpense}
            onOpenTransaction={onOpenTransaction}
            onOpenPendingQueue={onOpenPendingQueue}
          />
        </PumiPanelContext.Provider>,
      );
    },
  );

  return {
    container,
    onExitMinimal,
    onExpense,
    onOpenTransaction,
    onOpenPendingQueue,
    openPumi,
    unmount:
      /** Unmount root and remove DOM container. @returns Nothing. */ () => {
        act(
          /** Tear down React tree. @returns Nothing. */ () => {
            root.unmount();
          },
        );
        container.remove();
      },
  };
}

describe(
  'MinimalView',
  /** Verify minimalist workspace states and interactions. @returns Nothing. */ () => {
    beforeEach(
      /** Enable React act environment flag. @returns Nothing. */ () => {
        (
          globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
        ).IS_REACT_ACT_ENVIRONMENT = true;
      },
    );

    afterEach(
      /** Reset document body between tests. @returns Nothing. */ () => {
        document.body.innerHTML = '';
      },
    );

    it(
      'renders daily allowance, opens breakdown modal and exits back to full mode',
      /** Checks normal budgeted rendering and interactions. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const view = renderMinimal(ledger);

        expect(view.container.textContent).toContain('Có thể chi hôm nay');
        expect(view.container.textContent).toContain('Tổng dư ·');
        expect(view.container.textContent).toContain('Gần đây');

        const heroTrigger = view.container.querySelector<HTMLButtonElement>(
          '.minimal-hero-trigger',
        );
        expect(heroTrigger).not.toBeNull();
        act(
          /** Open breakdown dialog. @returns Nothing. */ () => {
            heroTrigger?.click();
          },
        );
        expect(view.container.textContent).toContain('Cách tính hôm nay');
        expect(view.container.textContent).toContain('Hạn mức kỳ này');

        const exitButton = view.container.querySelector<HTMLButtonElement>(
          '.minimal-exit-button',
        );
        act(
          /** Exit minimal mode. @returns Nothing. */ () => {
            exitButton?.click();
          },
        );
        expect(view.onExitMinimal).toHaveBeenCalledTimes(1);

        view.unmount();
      },
    );

    it(
      'shows over-budget state clearly when spending exceeds period limit',
      /** Checks negative remaining budget rendering. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const food = ledger.purposes.find(
          /** Locate first active expense purpose. @param purpose Purpose wallet. @returns Match flag. */ (
            purpose,
          ) => purpose.kind === 'expense',
        );
        expect(food).toBeDefined();
        const firstSource = ledger.sources[0];
        expect(firstSource).toBeDefined();
        ledger.transactions.push({
          id: 'tx-over-budget',
          type: 'expense',
          amount: 50_000_000,
          sourceId: firstSource!.id,
          purposeId: food!.id,
          note: 'Chi vượt hạn mức',
          occurredAt: `${ledger.period.start.slice(0, 10)}T12:00:00.000Z`,
          internal: false,
          sequence: ledger.transactions.length + 1,
          origin: 'manual',
          classification: 'confirmed',
        });

        const view = renderMinimal(ledger);
        expect(view.container.textContent).toContain('Đã vượt hạn mức kỳ này');
        expect(
          view.container.querySelector('.minimal-hero-amount.is-over'),
        ).not.toBeNull();

        view.unmount();
      },
    );

    it(
      'opens Pumi quick-ask bar with typed question and clears input',
      /** Verifies Pumi composer submission flow. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const view = renderMinimal(ledger);
        const input = view.container.querySelector<HTMLInputElement>(
          '.minimal-pumi-bar input',
        );
        const form =
          view.container.querySelector<HTMLFormElement>('.minimal-pumi-bar');
        expect(input).not.toBeNull();
        expect(form).not.toBeNull();

        act(
          /** Update input value via native setter and dispatch input event. @returns Nothing. */ () => {
            const setter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              'value',
            )?.set;
            setter?.call(input, 'Hôm nay ăn gì');
            input?.dispatchEvent(new Event('input', { bubbles: true }));
          },
        );

        act(
          /** Submit Pumi composer form. @returns Nothing. */ () => {
            form?.dispatchEvent(
              new Event('submit', { bubbles: true, cancelable: true }),
            );
          },
        );

        expect(view.openPumi).toHaveBeenCalledWith('Hôm nay ăn gì', 'text');
        expect(input?.value).toBe('');

        view.unmount();
      },
    );

    it(
      'opens the receipt camera directly from minimal mode',
      /** Exercise the scan shortcut. @returns No value. */ () => {
        const view = renderMinimal(createPhase2Ledger());
        try {
          act(
            /** Press scan. @returns No value. */ () => {
              view.container
                .querySelector<HTMLButtonElement>('.minimal-action-secondary')
                ?.click();
            },
          );
          expect(view.openPumi).toHaveBeenCalledWith(undefined, 'capture');
        } finally {
          view.unmount();
        }
      },
    );

    it(
      'shows pending classification alert row and triggers queue callback',
      /** Verifies pending alert visibility and click action. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        ledger.occurrences = [];
        const bankSource = ledger.sources.find(
          /** Prefer bank source wallet. @param source Source wallet. @returns Match flag. */ (
            source,
          ) => source.sourceType === 'bank',
        );
        expect(bankSource).toBeDefined();
        bankSource!.mode = 'linked';
        ledger.transactions.push({
          id: 'tx-pending-sepay',
          type: 'expense',
          amount: 120_000,
          sourceId: bankSource!.id,
          purposeId: '',
          note: 'SePay chưa phân loại',
          occurredAt: `${ledger.period.start.slice(0, 10)}T08:00:00.000Z`,
          internal: false,
          sequence: ledger.transactions.length + 1,
          origin: 'sync',
          classification: 'pending',
        });

        const view = renderMinimal(ledger);
        const alertRow =
          view.container.querySelector<HTMLButtonElement>('.minimal-alert-row');
        expect(alertRow).not.toBeNull();
        expect(alertRow?.textContent).toContain('chờ phân loại');

        act(
          /** Click pending alert row. @returns Nothing. */ () => {
            alertRow?.click();
          },
        );
        expect(view.onOpenPendingQueue).toHaveBeenCalledTimes(1);

        view.unmount();
      },
    );
  },
);
