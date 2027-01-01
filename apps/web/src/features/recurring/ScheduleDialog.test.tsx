/**
 * Purpose: Verify ScheduleDialog handles paused suggested purposes, clean kind toggles, and mode-aware amount/name ceilings.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import {
  checkPlanningRelations,
  type Schedule,
} from '../../app/models/prototype-planning';

const mockState = vi.hoisted(
  /** Initializes hoisted apiMode flag before dependent modules evaluate. @returns Mutable test state. */ () => ({
    apiMode: true,
  }),
);

vi.mock(
  '../../app/data/api-client',
  /** Mocks apiMode while forwarding PostWriteRefreshError and clock helpers. @returns Mock api-client module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../app/data/api-client')
    >('../../app/data/api-client');
    return {
      ...actual,
      get apiMode(): boolean {
        return mockState.apiMode;
      },
    };
  },
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Updates a controlled HTMLSelectElement value and dispatches a change event.
 * @param select Target select element.
 * @param value Next option value.
 * @returns No value.
 */
function setSelectValue(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLSelectElement.prototype,
    'value',
  )?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Updates a controlled HTMLInputElement value and dispatches an input event inside act.
 * @param input Target input element.
 * @param value Next input text.
 * @returns No value.
 */
function setInputValue(input: HTMLInputElement, value: string): void {
  act(
    /** Applies the controlled input value change. @returns No value. */ () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  );
}

/** Dispatches a cancelable form submit event and flushes microtasks inside act.
 * @param form Target form element.
 * @returns Promise settling after submit handlers finish.
 */
async function submitForm(form: HTMLFormElement): Promise<void> {
  await act(
    /** Triggers the form submit handler. @returns Promise settling after one microtask. */ async () => {
      form.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    },
  );
}

describe(
  'ScheduleDialog',
  /** Groups component tests for WEB-BUG-06 and WEB-BUG-02 dialog bounds. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(
      /** Creates an isolated DOM mount point before each test. @returns No value. */ () => {
        mockState.apiMode = true;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts the React root and resets module cache after each test. @returns No value. */ () => {
        act(
          /** Unmounts active React tree. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
        vi.resetModules();
        vi.restoreAllMocks();
      },
    );

    it(
      'allows clearing a paused suggestedPurposeId to none and resets targetType cleanly when toggling kind Chi -> Thu -> Chi',
      /** Verifies disabled paused purpose option, clearing to none, and clean Chi->Thu->Chi payloads passing checkPlanningRelations. @returns Promise settling after assertions. */ async () => {
        const { ScheduleDialog } = await import('./ScheduleDialog');
        const base = createPhase2Ledger();
        const pausedLedger = {
          ...base,
          purposes: base.purposes.map(
            /** Pauses purpose-food for the schedule edit fixture. @param p Purpose wallet. @returns Updated purpose. */ (
              p,
            ) => (p.id === 'purpose-food' ? { ...p, active: false } : p),
          ),
        };
        const existingSchedule: Schedule = {
          id: 'sched-paused-food',
          name: 'Bữa trưa văn phòng',
          kind: 'expense',
          amount: 100_000,
          sourceId: 'source-cash',
          targetType: 'purpose',
          targetId: 'purpose-food',
          startDate: '2026-11-11',
          nextDueDate: '2026-11-11',
          unit: 'month',
          interval: 1,
          status: 'active',
        };

        const savedPayloads: Schedule[] = [];
        const onSave = vi.fn(
          /** Records saved schedule payloads. @param s Saved schedule. @returns Resolved promise. */ async (
            s: Schedule,
          ) => {
            savedPayloads.push(s);
          },
        );
        const onClose = vi.fn();

        act(
          /** Renders ScheduleDialog editing a schedule whose suggested purpose is paused. @returns No value. */ () => {
            root.render(
              <ScheduleDialog
                ledger={pausedLedger}
                schedule={existingSchedule}
                onClose={onClose}
                onSave={onSave}
              />,
            );
          },
        );

        const targetSelect =
          container.querySelector<HTMLSelectElement>('#schedule-target')!;
        expect(targetSelect.value).toBe('purpose:purpose-food');
        const disabledOption = targetSelect.querySelector<HTMLOptionElement>(
          'option[value="purpose:purpose-food"]',
        );
        expect(disabledOption).not.toBeNull();
        expect(disabledOption?.disabled).toBe(true);
        expect(disabledOption?.textContent).toContain(
          'Ăn uống (đang tạm ngưng)',
        );

        // Clear target to "" -> saves as { targetType: 'none', targetId: undefined }
        act(
          /** Clears the paused suggested purpose back to empty option. @returns No value. */ () => {
            setSelectValue(targetSelect, '');
          },
        );
        const form = container.querySelector<HTMLFormElement>('form')!;
        await act(
          /** Submits the cleared schedule. @returns Promise settling after submit. */ async () => {
            form.dispatchEvent(
              new Event('submit', { bubbles: true, cancelable: true }),
            );
            await Promise.resolve();
          },
        );

        expect(savedPayloads[0]).toMatchObject({
          targetType: 'none',
          targetId: undefined,
        });

        // Toggle kind Chi -> Thu -> Chi and submit: must never emit { targetType: 'purpose', targetId: undefined }
        for (const kind of ['income', 'expense']) {
          act(
            /** Change the transaction direction. @returns Nothing. */ () => {
              container
                .querySelector<HTMLButtonElement>(
                  `.rc-kind button[value="${kind}"]`,
                )!
                .click();
            },
          );
        }
        await act(
          /** Submits after toggling kind back to expense. @returns Promise settling after submit. */ async () => {
            form.dispatchEvent(
              new Event('submit', { bubbles: true, cancelable: true }),
            );
            await Promise.resolve();
          },
        );

        const toggledPayload = savedPayloads[1]!;
        expect(toggledPayload.kind).toBe('expense');
        expect(toggledPayload.targetType).toBe('none');
        expect(toggledPayload.targetId).toBeUndefined();

        // Verify checkPlanningRelations accepts the toggled schedule without any issue
        const validator = z
          .object({
            schedules: z.array(z.any()),
            occurrences: z.array(z.any()),
            notifications: z.array(z.any()),
            pumiUsage: z.array(z.any()),
            transactions: z.array(z.any()),
          })
          .superRefine(
            /** Runs checkPlanningRelations on the saved schedule. @param val Candidate state. @param ctx Zod context. @returns No value. */ (
              val,
              ctx,
            ) => {
              checkPlanningRelations(
                val as Parameters<typeof checkPlanningRelations>[0],
                ctx,
              );
            },
          );
        const result = validator.safeParse({
          schedules: [toggledPayload],
          occurrences: [],
          notifications: [],
          pumiUsage: [],
          transactions: [],
        });
        expect(result.success).toBe(true);
      },
    );

    it(
      'accepts 10^15 VND and 100-character names in API mode and preserves 999_999_999 VND ceiling in Sandbox',
      /** Verifies text/numeric input setup and parseMoney ceiling validation in API vs Sandbox mode. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        const apiSave = vi.fn().mockResolvedValue(undefined);
        const { ScheduleDialog: ApiScheduleDialog } =
          await import('./ScheduleDialog');

        act(
          /** Renders ScheduleDialog in API mode. @returns No value. */ () => {
            root.render(
              <ApiScheduleDialog
                ledger={ledger}
                onClose={vi.fn()}
                onSave={apiSave}
              />,
            );
          },
        );
        const apiAmount =
          container.querySelector<HTMLInputElement>('#schedule-amount')!;
        expect(apiAmount.type).toBe('text');
        expect(apiAmount.inputMode).toBe('numeric');
        expect(
          container.querySelector<HTMLInputElement>('#schedule-name')
            ?.maxLength,
        ).toBe(100);

        const apiName =
          container.querySelector<HTMLInputElement>('#schedule-name')!;
        setInputValue(apiName, 'Tiết kiệm dài hạn');
        setInputValue(apiAmount, '1.000.000.000.000.000');
        await submitForm(container.querySelector('form')!);
        expect(apiSave).toHaveBeenCalledTimes(1);
        expect(apiSave.mock.calls[0]?.[0].amount).toBe(1_000_000_000_000_000);

        // Re-import in Sandbox mode (apiMode = false)
        act(
          /** Unmounts API-mode dialog before switching mode. @returns No value. */ () => {
            root.unmount();
          },
        );
        vi.resetModules();
        mockState.apiMode = false;
        root = createRoot(container);
        const sandboxSave = vi.fn().mockResolvedValue(undefined);
        const { ScheduleDialog: SandboxScheduleDialog } =
          await import('./ScheduleDialog');

        act(
          /** Renders ScheduleDialog in Sandbox mode. @returns No value. */ () => {
            root.render(
              <SandboxScheduleDialog
                ledger={ledger}
                onClose={vi.fn()}
                onSave={sandboxSave}
              />,
            );
          },
        );
        const sandboxName =
          container.querySelector<HTMLInputElement>('#schedule-name')!;
        const sandboxAmount =
          container.querySelector<HTMLInputElement>('#schedule-amount')!;
        setInputValue(sandboxName, 'Tiền nhà');
        setInputValue(sandboxAmount, '1.000.000.000');
        await submitForm(container.querySelector('form')!);
        expect(sandboxSave).not.toHaveBeenCalled();
        expect(container.textContent).toContain('999.999.999');

        setInputValue(sandboxAmount, '1.000.000');
        await submitForm(container.querySelector('form')!);
        expect(sandboxSave).toHaveBeenCalledTimes(1);
        expect(sandboxSave.mock.calls[0]?.[0].amount).toBe(1_000_000);
      },
    );
  },
);
