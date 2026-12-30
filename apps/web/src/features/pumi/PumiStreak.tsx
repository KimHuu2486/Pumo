/** Purpose: Show how many days in a row the user recorded a transaction. */
import { useEffect, useState, type JSX } from 'react';
import {
  fetchPumiStreak,
  type ApiPumiStreakDto,
} from '../../app/adapters/http/pumi-api';
import { Icon } from '../../components/Button';

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** Reads the streak again whenever the ledger gains or loses a transaction, or shows a local sandbox snapshot.
 * @param props Session token, ledger revision, and optional precomputed sandbox streak.
 * @returns One line with the last seven days, or nothing when the feature is off or unavailable.
 */
export function PumiStreak({
  token,
  revision,
  localStreak,
}: {
  token: string;
  revision: number;
  localStreak?: ApiPumiStreakDto;
}): JSX.Element | null {
  const [streak, setStreak] = useState<ApiPumiStreakDto>();

  useEffect(
    /** Fetches independently of chat when in API mode and discards superseded reads. @returns Request cleanup. */ () => {
      if (localStreak) return;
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
    [token, revision, localStreak],
  );

  const active = localStreak ?? streak;
  if (!active?.enabled || !Array.isArray(active.week)) return null;
  return (
    <section
      className="pumi-streak"
      aria-label="Chuỗi ghi chép"
      data-active={active.days > 0 || undefined}
    >
      <Icon name="flame" />
      <p>
        <strong>
          {active.days > 0 ? `Chuỗi ${active.days} ngày` : 'Chưa có chuỗi'}
        </strong>
        <span>
          {active.loggedToday
            ? `Hôm nay đã ghi chép. Dài nhất ${active.bestDays} ngày.`
            : active.days > 0
              ? 'Ghi một khoản hôm nay để duy trì chuỗi.'
              : 'Ghi một khoản hôm nay để bắt đầu.'}
        </span>
      </p>
      <ol>
        {active.week.map(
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
