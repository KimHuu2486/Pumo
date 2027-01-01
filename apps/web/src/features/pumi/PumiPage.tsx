/** Purpose: Render the full-page Pumi assistant shell around the shared PumiConversation component. */
import { useEffect, useRef, type JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState } from '../../app/models/index';
import { PageHeader } from '../../components/FeatureUI';
import { usePageChrome } from '../../components/page-chrome-context';
import { PumiConversation } from './PumiConversation';
import { usePumiChat } from './usePumiChat';

interface Props {
  ledger: LedgerState;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  query?: URLSearchParams;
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
}

/** Render the dedicated Pumi assistant route using the shared PumiConversation component.
 * @param props Ledger and command/navigation callbacks.
 * @returns Pumi page layout.
 */
export function PumiPage({
  ledger,
  dispatchFinance,
  dispatchRecurring,
  query,
  onOpenBudget,
  onOpenManual,
  onOpenTransaction,
  onOpenPendingQueue,
  testTools = false,
}: Props): JSX.Element {
  const { remoteUsage } = usePumiChat();
  const chat = useRef<HTMLElement>(null);

  const requestedAction = query?.get('action');
  const initialMode =
    requestedAction === 'receipt'
      ? 'receipt'
      : requestedAction === 'capture'
        ? 'capture'
        : 'text';
  const prefill = query?.get('prompt') ?? undefined;

  const used = apiMode
    ? (remoteUsage?.used ?? 0)
    : ledger.pumiUsage.filter(
        /** Count accepted requests today. @param item Usage receipt. @returns Date match. */ (
          item,
        ) => item.date === getScenarioDate(),
      ).length;
  const limit = remoteUsage?.limit ?? 15;

  useEffect(
    /** Keep the chat inside the visible viewport when a mobile keyboard opens. @returns Listener cleanup. */ () => {
      const viewport = window.visualViewport;
      /** Update only this chat layout, without changing application state. @returns Nothing. */
      function resize(): void {
        chat.current?.style.setProperty(
          '--pumi-viewport-height',
          `${Math.min(window.innerHeight, viewport?.height ?? window.innerHeight)}px`,
        );
      }
      resize();
      viewport?.addEventListener('resize', resize);
      window.addEventListener('resize', resize);
      return /** Release viewport listeners when leaving Pumi. @returns Nothing. */ () => {
        viewport?.removeEventListener('resize', resize);
        window.removeEventListener('resize', resize);
      };
    },
    [],
  );

  const mobile = usePageChrome()?.isMobile;
  const quota = (
    <span className="pumi-quota-badge">
      Đã dùng {used}/{limit}
      <span className="pumi-quota-period"> lượt hôm nay</span>
    </span>
  );

  return (
    <section className="phase2-page pumi-page pumi-chat" ref={chat}>
      <PageHeader
        title="Trợ lý Pumi"
        actions={mobile ? undefined : quota}
        mobileAction={quota}
      />
      <div className="pumi-column">
        <PumiConversation
          variant="page"
          ledger={ledger}
          dispatchFinance={dispatchFinance}
          dispatchRecurring={dispatchRecurring}
          initialMode={initialMode}
          prefill={prefill}
          onOpenBudget={onOpenBudget}
          onOpenManual={onOpenManual}
          onOpenTransaction={onOpenTransaction}
          onOpenPendingQueue={onOpenPendingQueue}
          testTools={testTools}
        />
      </div>
    </section>
  );
}
