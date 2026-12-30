/** Purpose: Highlight only the components reached by a request in the browser sandbox. */
import { Inspector, TimeTravel } from './LiveConsole';
import { usePlayback } from './use-playback';
import type { Activity } from './activity';
import { useEffect, useRef } from 'react';
import { checkpoints } from './sandbox-checkpoints';
import { SystemBoard } from './ArchitectureMap';
import type { Endpoint } from './api-catalog';
import type { SandboxResponse, SandboxStage } from './sandbox-api';
import './sandbox-map.css';

export interface RunTrace {
  stages: SandboxStage[];
  result?: SandboxResponse;
  activity?: Activity;
}
/** Present a live map and the exact failure returned by the active stage. @returns Trace panel. */
export function SandboxMap({
  endpoint,
  trace,
}: {
  endpoint: Endpoint;
  trace: RunTrace;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { stages, activity } = trace;
  const playback = usePlayback(Math.max(0, (activity?.steps.length ?? 1) - 1));
  const result = playback.done ? trace.result : undefined;
  const reviewing = !!activity && !playback.done;
  const labels = checkpoints(endpoint);
  const steps = activity
    ? activity.steps.slice(0, playback.cursor + 1)
    : stages.map(
        /** Resolve an observed step. @param stage Runtime checkpoint. @returns Diagram step. */ (
          stage,
        ) => labels[stage],
      );
  const cursor = steps.length - 1;
  const started = cursor >= 0;
  const failed = Boolean(result && result.status >= 400);
  const body = result?.body;
  const message =
    failed && body && typeof body === 'object' && 'message' in body
      ? String(body.message)
      : undefined;
  useEffect(
    /** Keep the map in view during the request, including on narrow readers. @returns Nothing. */ () => {
      if ((!activity && cursor === 0) || failed)
        panel.current?.scrollIntoView({
          block: 'nearest',
          behavior: 'instant',
        });
    },
    [cursor, failed, activity],
  );
  return (
    <div className="try-playback">
      <div
        className="lab-map sandbox-map"
        ref={panel}
        data-state={
          failed ? 'failed' : result ? 'done' : started ? 'running' : 'ready'
        }
      >
        <div className="sandbox-map-title">
          <strong>Luồng sandbox</strong>
          <span>
            {result
              ? result.status +
                ' · ' +
                (failed ? 'Lỗi' : result.replay ? 'Gửi lại' : 'Thành công')
              : reviewing
                ? 'Xem lại'
                : started
                  ? 'Đang chạy'
                  : 'Sẵn sàng'}
          </span>
        </div>
        <SystemBoard
          live
          steps={steps}
          cursor={cursor}
          failed={failed}
          finished={!!result}
        />
        <div className="sandbox-map-info" aria-live="polite">
          {started ? (
            <>
              <strong>
                {'Bước ' + steps.length + ' · ' + steps[cursor]![1]}
              </strong>
              {message && <div role="alert">{message}</div>}
              {result?.replay && <div>Đã xử lý trước đó · Không ghi trùng</div>}
            </>
          ) : (
            <span>
              Bấm Gửi vào sandbox để theo dõi từng bước trên dữ liệu cục bộ.
            </span>
          )}
        </div>
      </div>
      <div className="live-visual">
        <TimeTravel playback={playback} disabled={!activity} />
        {activity && (
          <details className="inline-steps">
            <summary>Chi tiết {activity.steps.length} bước</summary>
            <ol>
              {activity.steps.map(
                /** Seek to a recorded checkpoint. @param step One message. @param i Position. @returns Step button. */ (
                  step,
                  i,
                ) => (
                  <li key={i} data-stage={stages[i]}>
                    <button
                      aria-current={i === cursor ? 'step' : undefined}
                      onClick={
                        /** Review without a new dispatch. @returns Nothing. */ () =>
                          playback.seek(i)
                      }
                    >
                      <b>
                        {i === activity.steps.length - 1 && activity.error
                          ? '×'
                          : i + 1}
                      </b>
                      {step[1]}
                    </button>
                  </li>
                ),
              )}
            </ol>
          </details>
        )}
      </div>
      <Inspector
        item={activity}
        complete={playback.done}
        running={started && !activity}
      />
    </div>
  );
}
