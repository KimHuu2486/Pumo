/** Purpose: Show a selectable sequence diagram for the current API contract. */
import { useEffect, useState } from 'react';
import { apiFlow } from './api-flow';
import type { Endpoint } from './api-catalog';
import './api-sequence.css';

/** Render a sequence with participant lifelines and directed messages. @returns Operation walkthrough. */
export function ApiSequence({ endpoint }: { endpoint: Endpoint }) {
  const messages = apiFlow(endpoint);
  const lanes = [
    ...new Set(
      messages.flatMap(
        /** Collect participating systems. @returns Both ends. */ ({
          from,
          to,
        }) => [from, to],
      ),
    ),
  ];
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = messages.length - 1;
  const selected = messages[cursor]!;
  useEffect(
    /** Schedule one guided step at a time. @returns Timer cleanup. */ () => {
      if (!playing) return;
      const timer = window.setTimeout(
        /** Advance to the next message. @returns Nothing. */ () => {
          setCursor(cursor + 1);
          if (cursor + 1 === last) setPlaying(false);
        },
        2800,
      );
      return /** Clear any remaining timer. @returns Nothing. */ () =>
        window.clearTimeout(timer);
    },
    [cursor, playing, last],
  );
  return (
    <div className="api-sequence">
      <div className="seq-toolbar">
        <strong>Luồng minh họa</strong>
        <button
          className="lab-link"
          onClick={
            /** Toggle guided mode. @returns Nothing. */ () => {
              if (cursor === last) setCursor(0);
              setPlaying(!playing);
            }
          }
        >
          {playing ? 'Ⅱ Tạm dừng' : cursor === last ? '↻ Phát lại' : '▶ Phát'}
        </button>
      </div>
      <div className="seq-paper">
        <div className="seq-lanes">
          {lanes.map(
            /** Label a lifeline. @param name Participant. @returns System title. */ (
              name,
            ) => (
              <div
                key={name}
                data-active={name === selected.from || name === selected.to}
              >
                <span>{name}</span>
              </div>
            ),
          )}
        </div>
        {messages.map(
          /** Position a message relative to its lifelines. @param msg Exchange. @param i Index. @returns Selectable arrow. */ (
            msg,
            i,
          ) => {
            const start = lanes.indexOf(msg.from),
              end = lanes.indexOf(msg.to);
            const self = start === end;
            return (
              <button
                className="seq-row"
                key={i}
                aria-current={cursor === i ? 'step' : undefined}
                aria-label={
                  'Bước ' +
                  (i + 1) +
                  ' · ' +
                  msg.from +
                  ' → ' +
                  msg.to +
                  ' · ' +
                  msg.label
                }
                onClick={
                  /** Select a particular exchange. @returns Nothing. */ () => {
                    setPlaying(false);
                    setCursor(i);
                  }
                }
              >
                <span>
                  <b>{i + 1}</b>
                  {msg.label}
                </span>
                <i
                  data-back={end < start}
                  data-self={self}
                  style={{
                    left:
                      ((Math.min(start, end) + 0.5) * 100) / lanes.length + '%',
                    width:
                      ((self ? 0.31 : Math.abs(start - end)) * 100) /
                        lanes.length +
                      '%',
                  }}
                />
              </button>
            );
          },
        )}
      </div>
      <div className="seq-explanation" aria-live="polite">
        <strong>
          {selected.from} → {selected.to}
        </strong>
        <small>
          {cursor + 1} / {messages.length}
        </small>
        <p>{selected.detail}</p>
      </div>
      <small>
        Luồng thành công theo hợp đồng API. Sơ đồ không gửi request hay đo thời
        gian thực.
      </small>
    </div>
  );
}
