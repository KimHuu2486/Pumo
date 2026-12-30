/** Purpose: Explore logical Pumo request paths without issuing requests or simulating live telemetry. */
import { useEffect, useState } from 'react';
import { core, agent, type Endpoint } from './api-catalog';
import './architecture-map.css';

const nodes = {
  web: [
    'Pumo Web',
    'React · PWA',
    100,
    48,
    'M3 4h18v13H3zM8 21h8m-4-4v4',
    'Người dùng thao tác trên web. Trong Lab, các lệnh thử chỉ chạy trên sổ cục bộ.',
    'GET /api/v1/identity/profile',
  ],
  sepay: [
    'SePay',
    'Webhook',
    300,
    48,
    'M3 9h18L12 3zM6 12v6m6-6v6m6-6v6M3 21h18',
    'SePay thông báo biến động tài khoản qua webhook. Pumo đối chiếu tài khoản trước khi ghi nhận.',
    'POST /api/v1/sepay/webhook/{userId}',
  ],
  agent: [
    'Pumi Agent',
    'Python · tùy chọn',
    500,
    48,
    'M5 6h14q2 0 2 2v10H3V8q0-2 2-2M12 6V2m-4 9v2m8-2v2',
    'Dịch vụ Python tùy chọn, bật riêng cho từng tác vụ. Mặc định .NET xử lý nhận diện. Agent không được truy cập trực tiếp PostgreSQL.',
    'POST /internal/v1/agent/step',
  ],
  identity: [
    'Identity',
    'Phiên đăng nhập',
    100,
    178,
    'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6',
    'Xác thực phiên và xác định chủ tài khoản. API lấy danh tính từ phiên đã xác thực.',
    'GET /api/v1/identity/profile',
  ],
  ledger: [
    'Ledger',
    'Sổ giao dịch',
    300,
    178,
    'M4 6h16v14H4q-2 0-2-2V6q0-3 3-3h12M20 10h-6v6h6',
    'Quản lý ví, giao dịch thu chi và chuyển nội bộ. Sổ phân biệt nguồn tiền với mục đích sử dụng.',
    'POST /api/v1/ledger/transactions',
  ],
  pumi: [
    'Pumi',
    'Điều phối AI',
    500,
    178,
    'M10 3q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9M19 2v6m-3-3h6',
    'Kiểm tra đề xuất của Agent và tạo bản nháp. Chỉ ghi sổ sau khi người dùng xác nhận.',
    'POST /api/v1/pumi/drafts/text',
  ],
  notices: [
    'Notifications',
    'Thông báo',
    100,
    280,
    'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 21h4',
    'Quản lý hộp thông báo, trạng thái đã đọc và tùy chọn email.',
    'GET /api/v1/notifications',
  ],
  planning: [
    'Planning',
    'Ngân sách',
    300,
    280,
    'M3 21h18M5 17v-5h3v5zm6 0V8h3v9zm6 0V3h3v14z',
    'Phân bổ tiền theo kỳ và theo dõi mục tiêu. Phân bổ chỉ thay đổi hạn mức, tổng tài sản giữ nguyên.',
    'POST /api/v1/planning/periods/{id}/allocations',
  ],
  recurring: [
    'Recurring',
    'Lịch định kỳ',
    500,
    280,
    'M3 5h18v16H3zM3 10h18M8 2v6m8-6v6M8 15h3',
    'Tạo các lần đến hạn từ lịch định kỳ và liên kết chúng với giao dịch đã xác nhận.',
    'GET /api/v1/recurring/occurrences',
  ],
  db: [
    'PostgreSQL',
    'Dữ liệu',
    300,
    398,
    'M3 6a9 4 0 1 0 18 0 9 4 0 1 0-18 0v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0',
    'Lưu dữ liệu nghiệp vụ. Khóa theo chủ tài khoản giúp tuần tự hóa các thay đổi số dư.',
    'GET /api/v1/ledger/transactions',
  ],
} as const;
export type Unit = keyof typeof nodes;
export type Step = readonly [Unit, string, string?];
const flows: { label: string; steps: Step[] }[] = [
  {
    label: 'Ghi chi',
    steps: [
      [
        'web',
        'Nhập khoản chi 45.000 ₫, chọn ví và gửi kèm requestId.',
        nodes.ledger[6],
      ],
      ['identity', 'Kiểm tra phiên để xác định chủ ví.'],
      ['ledger', 'Kiểm tra ví nguồn, mục đích và số tiền trước khi ghi.'],
      [
        'db',
        'Khóa theo chủ ví và ghi giao dịch. Gửi lại cùng mã và nội dung sẽ không trừ tiền lần hai.',
        nodes.ledger[6],
      ],
    ],
  },
  {
    label: 'Phân bổ',
    steps: [
      [
        'web',
        'Chọn kỳ và chuyển 200.000 ₫ từ phần chưa phân bổ sang Ăn uống.',
        nodes.planning[6],
      ],
      ['identity', 'Xác định chủ ngân sách từ phiên hiện tại.'],
      ['planning', 'Kiểm tra kỳ và số tiền còn có thể phân bổ.'],
      [
        'db',
        'Lưu phân bổ. Hạn mức Ăn uống tăng 200.000 ₫, tổng tài sản giữ nguyên.',
        nodes.planning[6],
      ],
    ],
  },
  {
    label: 'SePay',
    steps: [
      ['sepay', 'SePay gửi mã biến động cùng thông tin tài khoản tới webhook.'],
      [
        'ledger',
        'Kiểm tra khóa webhook, khớp tài khoản và loại biến động đã xử lý.',
        nodes.sepay[6],
      ],
      [
        'db',
        'Lưu biến động mới theo ví. Pumo bỏ qua số dư accumulated do SePay gửi.',
        nodes.sepay[6],
      ],
    ],
  },
  {
    label: 'Pumi',
    steps: [
      [
        'web',
        'Gửi yêu cầu “Hôm nay chi 50.000 tiền mặt ăn trưa”.',
        nodes.pumi[6],
      ],
      ['identity', 'Xác thực phiên trước khi cung cấp ngữ cảnh cho Pumi.'],
      [
        'pumi',
        'Ví dụ này bật nhận diện văn bản qua Python Agent. Mặc định .NET tự xử lý bước này.',
      ],
      [
        'agent',
        'Trích xuất thông tin giao dịch. Kết quả chỉ là đề xuất.',
        'POST /internal/v1/recognize/text',
      ],
      [
        'pumi',
        'Kiểm tra đề xuất và trả thẻ nháp. Dừng ở đây nếu người dùng chưa xác nhận.',
      ],
      [
        'web',
        'Người dùng kiểm tra số tiền, ví và nhấn xác nhận.',
        'PUT /api/v1/pumi/drafts/{id}/confirmation',
      ],
      [
        'ledger',
        'Sau xác nhận, kiểm tra và ghi giao dịch theo chủ ví.',
        'PUT /api/v1/pumi/drafts/{id}/confirmation',
      ],
      ['db', 'Lưu giao dịch và liên kết mã giao dịch với bản nháp.'],
    ],
  },
];
const links: [Unit, Unit, string][] = [
  ['web', 'identity', 'M100 80V146'],
  ['sepay', 'ledger', 'M300 80V146'],
  ['pumi', 'agent', 'M500 146V80'],
  ['identity', 'ledger', 'M179 178H221'],
  ['identity', 'planning', 'M100 210V229H200V280H221'],
  ['identity', 'pumi', 'M170 146V132H430V146'],
  ['ledger', 'db', 'M221 195H200V340H273V366'],
  ['planning', 'db', 'M300 312V366'],
  ['notices', 'db', 'M100 312V398H221'],
  ['recurring', 'db', 'M500 312V398H379'],
  ['pumi', 'web', 'M421 159H400V96H155V80'],
  ['web', 'ledger', 'M179 48H200V160H221'],
];
const catalog = [...core, ...agent];
/** Render a navigable diagram and a step-by-step walkthrough. @returns Architecture explorer. */
export function ArchitectureMap({
  openApi,
}: {
  openApi: (e: Endpoint) => void;
}) {
  const [index, setIndex] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [inspect, setInspect] = useState<Unit>();
  const steps = flows[index]!.steps;
  const current = steps[cursor]!;
  const selected = inspect ?? current[0];
  const [label, , , , , description, route] = nodes[selected];
  const key = inspect ? route : (current[2] ?? route);
  const endpoint = catalog.find(
    /** Match an operation exactly. @param e Catalog item. @returns Match. */ (
      e,
    ) => e.method + ' ' + e.path === key,
  );
  const last = cursor === steps.length - 1;
  useEffect(
    /** Advance only during explicit playback. @returns Timer cleanup. */ () => {
      if (!playing) return;
      const timer = window.setTimeout(
        /** Show the next step. @returns Nothing. */ () => {
          if (cursor + 1 === steps.length - 1) setPlaying(false);
          setCursor(cursor + 1);
        },
        3200,
      );
      return /** Cancel pending progress. @returns Nothing. */ () =>
        window.clearTimeout(timer);
    },
    [cursor, playing, steps],
  );
  /** Seek while leaving inspection mode. @param position Step index. @returns Nothing. */
  function seek(position: number) {
    setPlaying(false);
    setInspect(undefined);
    setCursor(position);
  }
  return (
    <div className="lab-map">
      <div className="map-tabs" role="group" aria-label="Luồng nghiệp vụ">
        {flows.map(
          /** Choose a scenario. @param flow Scenario. @param i Index. @returns Control. */ (
            flow,
            i,
          ) => (
            <button
              key={flow.label}
              aria-pressed={index === i}
              onClick={
                /** Begin a new scenario. @returns Nothing. */ () => {
                  setIndex(i);
                  seek(0);
                }
              }
            >
              {flow.label}
            </button>
          ),
        )}
      </div>
      <SystemBoard
        steps={steps}
        cursor={cursor}
        inspect={inspect}
        choose={
          /** Explore any component outside guided playback. @param id Selected component. @returns Nothing. */ (
            id,
          ) => {
            setPlaying(false);
            setInspect(id);
          }
        }
      />
      <div className="map-info">
        <div className="map-controls">
          <button
            onClick={
              /** Toggle guided playback. @returns Nothing. */ () => {
                setInspect(undefined);
                if (last) setCursor(0);
                setPlaying(!playing);
              }
            }
          >
            {playing ? 'Ⅱ Dừng' : last ? '↻ Phát lại' : '▶ Phát'}
          </button>
          {steps.map(
            /** Jump to a step. @param s Step. @param i Index. @returns Step control. */ (
              s,
              i,
            ) => (
              <button
                key={i}
                aria-label={'Bước ' + (i + 1) + ' · ' + nodes[s[0]][0]}
                aria-current={!inspect && i === cursor ? 'step' : undefined}
                onClick={/** Select a step. @returns Nothing. */ () => seek(i)}
              >
                {i + 1}
              </button>
            ),
          )}
        </div>
        <div aria-live="polite">
          <strong>{label}</strong>
          <span>
            {inspect
              ? 'Thành phần'
              : 'Bước ' + (cursor + 1) + ' / ' + steps.length}
          </span>
          <p>{inspect ? description : current[1]}</p>
        </div>
        {endpoint && (
          <button
            className="map-endpoint"
            title="Mở API Reference"
            onClick={
              /** Navigate to this API. @returns Nothing. */ () =>
                openApi(endpoint)
            }
          >
            <b>{endpoint.method}</b>
            <code>{endpoint.path}</code> ↗
          </button>
        )}
      </div>
    </div>
  );
}

const sandboxLinks: [Unit, Unit, string][] = [
  ['identity', 'notices', 'M100 210V248'],
  ['identity', 'recurring', 'M115 210V229H500V248'],
  ['web', 'planning', 'M179 57H191V236H300V248'],
  ['web', 'notices', 'M21 48H13V280H21'],
  ['web', 'recurring', 'M146 80V89H590V280H579'],
  ['pumi', 'ledger', 'M421 178H379'],
  ['pumi', 'db', 'M421 194H400V339H330V366'],
  ['identity', 'db', 'M21 178H16V398H221'],
];
/** Draw the shared topology for a guided example or actual sandbox checkpoints. @returns System diagram. */
export function SystemBoard({
  steps,
  cursor,
  inspect,
  choose,
  live = false,
  failed = false,
  finished = false,
}: {
  steps: Step[];
  cursor: number;
  inspect?: Unit;
  choose?: (id: Unit) => void;
  live?: boolean;
  failed?: boolean;
  finished?: boolean;
}) {
  const selected = inspect ?? steps[cursor]?.[0];
  return (
    <div className="map-board">
      <div className="map-boundary">
        <span>{live ? 'LAB' : '.NET 10'}</span>
      </div>
      <svg viewBox="0 0 600 448" aria-hidden="true">
        {(live ? [...links, ...sandboxLinks] : links).map(
          /** Highlight the path for this scenario. @returns Connector. */ ([
            a,
            b,
            d,
          ]) => {
            const active = steps.some(
              /** Match consecutive nodes. @param s Step. @param i Index. @returns Connection. */ (
                s,
                i,
              ) =>
                (s[0] === a && steps[i + 1]?.[0] === b) ||
                (s[0] === b && steps[i + 1]?.[0] === a),
            );
            if (
              live &&
              !active &&
              sandboxLinks.some(
                /** Hide unused sandbox connectors. @returns Match. */ ([
                  ,
                  ,
                  line,
                ]) => line === d,
              )
            )
              return null;
            const from = steps
              .slice(0, cursor)
              .findLast(
                /** Skip repeated stages in one component. @returns Previous component. */ ([
                  unit,
                ]) => unit !== selected,
              )?.[0];
            const focus = inspect
              ? inspect === a || inspect === b
              : (from === a && selected === b) ||
                (from === b && selected === a);
            return (
              <path
                key={d}
                d={d}
                data-line={
                  focus && failed
                    ? 'error'
                    : focus && !finished
                      ? 'focus'
                      : active && !inspect
                        ? 'route'
                        : 'idle'
                }
                data-back={from === b}
              />
            );
          },
        )}
      </svg>
      {(Object.keys(nodes) as Unit[]).map(
        /** Position an accessible module. @param id Component. @returns Node. */ (
          id,
        ) => {
          const [name, caption, x, y, icon] = nodes[id];
          const local = live && id === 'db';
          const Node = live ? 'div' : 'button';
          return (
            <Node
              key={id}
              className="map-node"
              style={{ left: x / 6 + '%', top: y / 4.48 + '%' }}
              aria-pressed={live ? undefined : selected === id}
              data-selected={selected === id}
              data-failed={failed && selected === id}
              data-route={
                !inspect &&
                steps.some(
                  /** Test participation. @param s Step. @returns Visibility. */ (
                    s,
                  ) => s[0] === id,
                )
              }
              onClick={
                choose
                  ? /** Select a module. @returns Nothing. */ () => choose(id)
                  : undefined
              }
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={icon} />
              </svg>
              <span>
                {local ? 'Sổ Lab' : name}
                <small>{local ? 'Cục bộ' : caption}</small>
              </span>
            </Node>
          );
        },
      )}
    </div>
  );
}
