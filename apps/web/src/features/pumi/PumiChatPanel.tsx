/** Purpose: Render the floating desktop Pumi chat panel (non-modal) and full-screen mobile Pumi modal sharing PumiConversation. */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type JSX,
} from 'react';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState } from '../../app/models/index';
import pumiLauncherArt from '../../assets/pumi-launcher.webp';
import { Icon } from '../../components/Button';
import { PumiConversation } from './PumiConversation';
import { usePumiChat } from './usePumiChat';

export interface PumiChatPanelProps {
  side: 'left' | 'right';
  origin: { x: number; y: number };
  isMobile: boolean;
  ledger: LedgerState;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  prefill?: string;
  initialMode?: 'text' | 'receipt' | 'capture';
  modeRequestSeq?: number;
  focusTarget?: 'input' | 'send';
  onOpenBudget?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenManual?: () => void;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenPendingQueue?: () => void;
  testTools?: boolean;
  onClose: () => void;
  onOpenFullPage: () => void;
}

/** Render the floating Pumi assistant panel (non-modal on desktop, modal full-screen on mobile).
 * @param props Docking side, launcher origin, mobile flag, ledger dispatchers and lifecycle callbacks.
 * @returns Floating dialog element.
 */
export function PumiChatPanel({
  side,
  origin,
  isMobile,
  ledger,
  dispatchFinance,
  dispatchRecurring,
  prefill,
  initialMode = 'text',
  modeRequestSeq,
  focusTarget = 'input',
  onOpenBudget,
  onOpenManual,
  onOpenTransaction,
  onOpenPendingQueue,
  testTools = false,
  onClose,
  onOpenFullPage,
}: PumiChatPanelProps): JSX.Element {
  const { remoteUsage } = usePumiChat();
  const desktopRef = useRef<HTMLDivElement>(null);
  const mobileDialogRef = useRef<HTMLDialogElement>(null);

  const used = apiMode
    ? (remoteUsage?.used ?? 0)
    : ledger.pumiUsage.filter(
        /** Count accepted requests today. @param item Usage receipt. @returns Date match. */ (
          item,
        ) => item.date === getScenarioDate(),
      ).length;
  const limit = remoteUsage?.limit ?? 15;

  useLayoutEffect(
    /** Show the panel before the camera effect so the camera stays on top. @returns Event listener cleanup. */ () => {
      if (!isMobile) return;
      const dialog = mobileDialogRef.current;
      if (!dialog) return;
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
      /** Prevent immediate uncoordinated native close and delegate to onClose. @param event Cancel event. @returns Nothing. */
      function handleCancel(event: Event): void {
        event.preventDefault();
        onClose();
      }
      dialog.addEventListener('cancel', handleCancel);
      return /** Remove cancel listener and close dialog on unmount. @returns Nothing. */ () => {
        dialog.removeEventListener('cancel', handleCancel);
        if (dialog.open) dialog.close();
      };
    },
    [isMobile, onClose],
  );

  useEffect(
    /** Focus composer textarea or Send button when the panel opens. @returns Frame cleanup. */ () => {
      const frame = requestAnimationFrame(
        /** Apply initial focus inside the mounted panel container. @returns Nothing. */ () => {
          const root = isMobile ? mobileDialogRef.current : desktopRef.current;
          if (!root || document.querySelector('dialog.camera-overlay[open]'))
            return;
          if (focusTarget === 'send') {
            const sendBtn = root.querySelector<HTMLButtonElement>(
              'button[type="submit"], .pumi-composer-actions .button-primary',
            );
            if (sendBtn && !sendBtn.disabled) {
              sendBtn.focus();
              return;
            }
          }
          root.querySelector<HTMLTextAreaElement>('textarea')?.focus();
        },
      );
      return /** Cancel pending focus frame. @returns Nothing. */ () =>
        cancelAnimationFrame(frame);
    },
    [isMobile, focusTarget, prefill],
  );

  useEffect(
    /** Close desktop non-modal panel on Escape unless a child modal dialog is active. @returns Keydown listener cleanup. */ () => {
      if (isMobile) return;
      /** Handle global Escape to dismiss the non-modal desktop panel. @param event Keyboard event. @returns Nothing. */
      function onKeyDown(event: KeyboardEvent): void {
        if (event.key !== 'Escape') return;
        if (document.querySelector('dialog[open]')) return;
        event.preventDefault();
        onClose();
      }
      window.addEventListener('keydown', onKeyDown);
      return /** Remove Escape listener. @returns Nothing. */ () =>
        window.removeEventListener('keydown', onKeyDown);
    },
    [isMobile, onClose],
  );

  const header = (
    <header className="pumi-panel-head">
      <div className="pumi-panel-brand">
        <img src={pumiLauncherArt} alt="" width={28} height={32} />
        <strong>Pumi</strong>
        <span className="pumi-quota-badge">
          {used}/{limit}
          <span className="sr-only"> lượt hôm nay</span>
        </span>
      </div>
      <div className="pumi-panel-actions">
        <button
          type="button"
          className="subtle-button compact-button"
          onClick={onOpenFullPage}
        >
          Mở trang Pumi
        </button>
        <button
          type="button"
          className="icon-button pumi-panel-close"
          aria-label="Đóng"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
    </header>
  );

  const body = (
    <div className="pumi-panel-body">
      <PumiConversation
        variant="panel"
        ledger={ledger}
        dispatchFinance={dispatchFinance}
        dispatchRecurring={dispatchRecurring}
        initialMode={initialMode}
        modeRequestSeq={modeRequestSeq}
        prefill={prefill}
        onOpenBudget={onOpenBudget}
        onOpenManual={onOpenManual}
        onOpenTransaction={onOpenTransaction}
        onOpenPendingQueue={onOpenPendingQueue}
        testTools={testTools}
      />
    </div>
  );

  if (isMobile) {
    return (
      <dialog
        ref={mobileDialogRef}
        className="pumi-panel pumi-panel--mobile"
        aria-label="Pumi"
      >
        {header}
        {body}
      </dialog>
    );
  }

  const originStyle = {
    '--panel-origin-x': side === 'left' ? '28px' : 'calc(100% - 28px)',
    '--panel-origin-y': `${Math.max(40, Math.min(600, origin.y))}px`,
  } as CSSProperties;

  return (
    <div
      ref={desktopRef}
      className={`pumi-panel pumi-panel--desktop pumi-panel--${side}`}
      role="dialog"
      aria-modal="false"
      aria-label="Pumi"
      style={originStyle}
    >
      {header}
      {body}
    </div>
  );
}
