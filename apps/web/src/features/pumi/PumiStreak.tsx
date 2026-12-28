/** Purpose: Show how many days in a row the user recorded a transaction. */
import { useEffect, useState, type JSX } from 'react';
import {
  fetchPumiStreak,
  type ApiPumiStreakDto,
} from '../../app/adapters/http/pumi-api';
import { Icon } from '../../components/Button';

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** Reads the streak again whenever the ledger gains or loses a transaction.
 * @param props Session token and a value that changes with the ledger.
 * @returns One line with the last seven days, or nothing when the feature is off or unavailable.
 */
export function PumiStreak({
  token,
  revision,
}: {
  token: string;
  revision: number;
}): JSX.Element | null {
  const [streak, setStreak] = useState<ApiPumiStreakDto>();

  useEffect(
    /** Fetches independently of chat and discards superseded reads. @returns Request cleanup. */ () => {
      let current = true;
      fetchPumiStreak(token).then(
        /** Keeps a usable reply. @param value Server reply. @returns Nothing. */ (
          value,
        ) => {
          if (current)
            setStreak(
              value?.enabled && Array.isArray(value.week) ? value : undefined,
            );
        },
        /** Hides the line when the read fails. @returns Nothing. */ () => {
          if (current) setStreak(undefined);
        },
      );
      return /** Ignores results after cleanup. @returns Nothing. */ () => {
        current = false;
      };
    },
    [token, revision],
  );

  if (!streak) return null;
  return (
    <section
      className="pumi-streak"
      aria-label="Streak ghi chép"
      data-active={streak.days > 0 || undefined}
    >
      <Icon name="flame" />
      <p>
        <strong>
          {streak.days > 0 ? `Streak ${streak.days} ngày` : 'Chưa có streak'}
        </strong>
        <span>
          {streak.loggedToday
            ? `Hôm nay đã ghi chép. Dài nhất ${streak.bestDays} ngày.`
            : streak.days > 0
              ? 'Ghi một khoản hôm nay để giữ streak.'
              : 'Ghi một khoản hôm nay để bắt đầu.'}
        </span>
      </p>
      <ol>
        {streak.week.map(
          /** Marks one day. @param day Date and whether it has a transaction. @returns Dot with its weekday. */ (
            day,
          ) => (
            <li key={day.date} data-logged={day.logged || undefined}>
              <i aria-hidden="true">{day.logged && <Icon name="check" />}</i>
              <span aria-hidden="true">
                {WEEKDAYS[new Date(`${day.date}T00:00:00Z`).getUTCDay()]}
              </span>
              <span className="sr-only">
                {day.date.split('-').reverse().join('/')}
                {day.logged ? ' đã ghi' : ' chưa ghi'}
              </span>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}
