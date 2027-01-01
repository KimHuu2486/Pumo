/** Purpose: Keep purpose and savings goal choices consistent across ledger forms. */
import type { CSSProperties, JSX } from 'react';

interface Choice {
  id: string;
  name: string;
  color: string;
}

interface Props {
  purposes: readonly Choice[];
  incomePurposes?: readonly Choice[];
  goals?: readonly Choice[];
  rawIds?: boolean;
  amountLabel?: (id: string, goal: boolean) => string | undefined;
}

/** Render named, color-coded choices while preserving each form's ID format.
 * @param props Eligible options and value convention.
 * @returns Select options grouped when more than one category is available.
 */
export function TargetOptions({
  purposes,
  incomePurposes = [],
  goals = [],
  rawIds = false,
  amountLabel,
}: Props): JSX.Element {
  const groups = [
    { label: 'Mục đích chi', type: 'purpose', items: purposes },
    { label: 'Mục đích thu', type: 'purpose', items: incomePurposes },
    { label: 'Quỹ mục tiêu', type: 'goal', items: goals },
  ].filter(
    /** Omit empty groups. @param group Choice category. @returns Whether choices exist. */ (
      group,
    ) => group.items.length > 0,
  );
  return (
    <>
      {groups.map(
        /** Keep the category visible for mixed lists. @param group Available choices. @returns Group or plain options. */ (
          group,
        ) => {
          const options = group.items.map(
            /** Preserve the wallet or goal color. @param item Available choice. @returns Option element. */ (
              item,
            ) => (
              <option
                key={item.id}
                data-amount={amountLabel?.(item.id, group.type === 'goal')}
                value={rawIds ? item.id : group.type + ':' + item.id}
                style={{ '--target-color': item.color } as CSSProperties}
              >
                {item.name}
              </option>
            ),
          );
          return groups.length === 1 && group.type !== 'goal' ? (
            options
          ) : (
            <optgroup key={group.label} label={group.label}>
              {options}
            </optgroup>
          );
        },
      )}
    </>
  );
}
