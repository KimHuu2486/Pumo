/** Purpose: Show dismissible, server-formatted budget warnings above a Pumi conversation. */
import { useEffect, useId, useState, type JSX } from 'react';
import {
  fetchPumiInsights,
  type ApiPumiInsightDto,
} from '../../app/adapters/http/pumi-api';
import { Icon } from '../../components/Button';

/** Read warnings on mount and after a confirmed draft, keeping dismissal local to this view.
 * @param props Session token and most recently confirmed draft ID.
 * @returns A labelled warning list or nothing when hidden or unavailable.
 */
export function PumiInsightStrip({
  token,
  lastConfirmedId,
}: {
  token: string;
  lastConfirmedId?: string;
}): JSX.Element | null {
  const headingId = useId();
  const [items, setItems] = useState<ApiPumiInsightDto[]>([]);
  const [hidden, setHidden] = useState(false);

  useEffect(
    /** Fetch independently of chat and discard superseded reads. @returns Request cleanup. */ () => {
      let current = true;
      /** Hide unavailable warnings without interrupting the conversation. @returns Completion. */
      async function load(): Promise<void> {
        try {
          const { items } = await fetchPumiInsights(token);
          if (!current) return;
          const valid =
            Array.isArray(items) &&
            items.every(
              /** Check fields used by React. @param item Returned warning. @returns Whether it can render safely. */
              (item) =>
                typeof item?.purposeId === 'string' &&
                typeof item.message === 'string',
            );
          setItems(valid ? items : []);
        } catch {
          if (current) setItems([]);
        }
      }
      void load();
      return /** Ignore results after cleanup. @returns Nothing. */ () => {
        current = false;
      };
    },
    [token, lastConfirmedId],
  );

  if (hidden || !items.length) return null;
  return (
    <section className="pumi-insights" aria-labelledby={headingId}>
      <h2 id={headingId}>Pumi lưu ý</h2>
      <button
        type="button"
        className="icon-button pumi-panel-close"
        aria-label="Ẩn lưu ý"
        onClick={
          /** Dismiss for the rest of this mount. @returns Nothing. */ () =>
            setHidden(true)
        }
      >
        <Icon name="x" />
      </button>
      <ul>
        {items.map(
          /** Preserve the server's wording and order. @param item Purpose warning. @returns One list item. */
          (item) => (
            <li key={item.purposeId}>{item.message}</li>
          ),
        )}
      </ul>
    </section>
  );
}
