/** Purpose: Explain verified Pumo boundaries with the original engineering diagrams. */
import { useRef, useState } from 'react';
import { ArchitectureMap } from './ArchitectureMap';
import type { Endpoint } from './api-catalog';
import architecture from '../../../../docs/assets/pumo-architecture.png';
import moduleContracts from '../../../../docs/assets/pumo-module-contracts.png';
import atomicCommit from '../../../../docs/assets/pumo-atomic-commit.png';
import eventCascade from '../../../../docs/assets/pumo-event-cascade.png';
import model from '../../../../docs/assets/pumo-data-model.png';
import ownerRace from '../../../../docs/assets/pumo-owner-race.png';
import lockScopes from '../../../../docs/assets/pumo-lock-scopes.png';
import workerClaims from '../../../../docs/assets/pumo-worker-claims.png';
import syncAsync from '../../../../docs/assets/pumo-sync-async.png';
import webhook from '../../../../docs/assets/pumo-sepay-webhook.png';
import workflow from '../../../../docs/assets/pumo-ai-workflow.png';
import loop from '../../../../docs/assets/pumo-agentic-loop.png';
import trust from '../../../../docs/assets/pumo-zero-trust-sequence.png';
import botRouting from '../../../../docs/assets/pumo-bot-routing.png';
import identityFlows from '../../../../docs/assets/pumo-identity-flows.png';
import ledgerPosting from '../../../../docs/assets/pumo-ledger-posting.png';
import planningBalance from '../../../../docs/assets/pumo-planning-balance.png';
import recurringOccurrence from '../../../../docs/assets/pumo-recurring-occurrence.png';
import notificationsDelivery from '../../../../docs/assets/pumo-notifications-delivery.png';
import { preferredScrollBehavior } from '../app/platform/ui-preferences';
import { ADVISORY_LOCKS } from './lab-contracts';

const chapters = [
  {
    id: 'intro',
    title: 'Bản đồ hệ thống',
    text: 'Pumo tách một ứng dụng .NET 10 thành sáu miền nghiệp vụ. Identity quản lý phiên. Ledger ghi dòng tiền. Planning phân bổ ngân sách. Recurring theo dõi kỳ hạn. Notifications gửi nhắc nhở. Pumi hỗ trợ nhập liệu.',
    figures: [[architecture, 'Kiến trúc tổng thể của Pumo']],
  },
  {
    id: 'wallets',
    title: 'Hai loại ví',
    text: 'Ví nguồn trả lời “Tiền ở đâu?”. Ví mục đích trả lời “Tiền dùng làm gì?”. Phân bổ 200.000 ₫ cho Ăn uống làm giảm phần chưa phân bổ cùng số tiền. Chỉ khi bạn chi tiền, số dư ví nguồn mới giảm.',
    figures: [[model, 'Mô hình dữ liệu và quan hệ giữa các ví']],
  },
  {
    id: 'cross-module',
    title: 'Giao tiếp xuyên module & Commit nguyên tử',
    text: 'Sáu module dùng chung một kết nối và một DbTransaction trong ScopedDatabaseSession. Các module chỉ gọi nhau qua interface *.Contracts và phát sự kiện pre-commit qua InProcessIntegrationEventBus — cấm truy vấn chéo schema (kiểm chứng bởi ArchitectureFitnessTests).',
    figures: [
      [moduleContracts, 'Phụ thuộc giữa 6 module qua *.Contracts'],
      [atomicCommit, '6 DbContext hội tụ vào 1 transaction nguyên tử'],
      [eventCascade, 'Lan truyền sự kiện pre-commit và coalescing'],
    ],
  },
  {
    id: 'locks',
    title: '9 Advisory Locks & Idempotency',
    text: 'Idempotency (RequestId + composite unique index) chặn gửi lại cùng một lệnh. Khóa Owner (#0) tuần tự hóa hai lệnh khác nhau cùng tranh một bất biến số dư. Khóa #91 và #97 dùng kết nối trực tiếp PumoDirect theo phiên, còn EmailDeliveryWorker dùng FOR UPDATE SKIP LOCKED để nhiều replica cùng rút hàng đợi.',
    figures: [
      [ownerRace, 'Idempotency vs Owner Lock khi tranh chấp số dư'],
      [lockScopes, 'Hai vòng đời khóa và thứ tự chống deadlock'],
      [workerClaims, 'Leader Election vs Concurrent Outbox Claiming'],
    ],
  },
  {
    id: 'execution',
    title: 'Đồng bộ, Bất đồng bộ & Worker',
    text: 'Vạch POSTGRESQL COMMIT tách rõ phần ghi sổ nguyên tử khỏi gửi mail bền vững (EmailDeliveryWorker), thông báo bot best-effort (BotDelivery 8 giây), 5 worker quét định kỳ (#91) và vòng lặp xác nhận người dùng của Pumi.',
    figures: [[syncAsync, 'Ranh giới COMMIT và ba mức cam kết phân phối']],
  },
  {
    id: 'sepay',
    title: 'Đối soát SePay Webhook',
    text: 'API xác thực khóa webhook của chủ kết nối, khớp số tài khoản và tài khoản ảo rồi đối chiếu mã biến động trên từng ví. SePay cung cấp biến động, không cung cấp số dư chuẩn. Pumo bỏ qua trường accumulated và dùng mốc số dư đã xác nhận để đối soát.',
    figures: [[webhook, 'Từ webhook SePay đến giao dịch đã đối soát']],
  },
  {
    id: 'modules',
    title: 'Chi tiết từng Bounded Context',
    text: 'Mỗi module giữ schema, bất biến và ranh giới trách nhiệm riêng: Identity hội tụ 4 kênh xác thực, Ledger ghi sổ kép đối ứng, Planning bảo toàn Unallocated, Recurring chặn sinh trùng kỳ hạn và Notifications tách bạch outbox bền vững với BotDelivery best-effort.',
    figures: [
      [identityFlows, 'Identity: 4 kênh xác thực và phiên cô lập'],
      [ledgerPosting, 'Ledger: ghi sổ kép và retry sau xóa mềm'],
      [planningBalance, 'Planning: waterfall bảo toàn Unallocated'],
      [recurringOccurrence, 'Recurring: timeline và Unique Constraint'],
      [notificationsDelivery, 'Notifications: Email Outbox vs BotDelivery'],
    ],
  },
  {
    id: 'pumi',
    title: 'Vòng lặp Zero-Trust Pumi AI',
    text: 'PumiAgentLoop giới hạn mỗi lượt ở 8,5 giây. Agent đề nghị gọi công cụ, còn .NET kiểm tra danh sách 16 công cụ và thực thi theo phiên người dùng. PumiFactSheet kiểm tra số liệu trong câu trả lời. Với yêu cầu ghi chi, Pumi tạo thẻ nháp và chờ bạn xác nhận.',
    figures: [
      [loop, 'Vòng lặp công cụ và Fast Path của Pumi'],
      [trust, 'Từ đề xuất đến xác nhận ghi sổ'],
      [botRouting, 'Định tuyến Bot Telegram và Zalo'],
    ],
  },
  {
    id: 'workflow',
    title: 'Quy trình phát triển & CI/CD',
    text: 'Thay đổi đi qua nhánh tách biệt, 6 lane CI chạy song song (gồm 2×2 shard Playwright) và 4 luồng triển khai tự động: Staging, Pumo Lab, Landing và Production.',
    figures: [[workflow, 'Quy trình phát triển, CI song song và triển khai']],
  },
] as const;
/** Read chapters in place, preserving the current app state. @returns Handbook and zoom dialog. */
export function LabDocsView({ openApi }: { openApi: (e: Endpoint) => void }) {
  const panel = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState('intro');
  const [image, setImage] = useState({ url: '', title: '' });
  const [zoom, setZoom] = useState(100);
  /** Keep the chapter index in sync during manual scroll. @returns Nothing. */
  function track() {
    const root = panel.current;
    if (!root) return;
    let current = 'intro';
    for (const item of root.querySelectorAll('section'))
      if (
        item.getBoundingClientRect().top <=
        Math.max(
          root.getBoundingClientRect().top,
          root.parentElement?.getBoundingClientRect().top ?? 0,
        ) +
          100
      )
        current = item.id;
    setActive(current);
  }
  return (
    <div className="lab-docs" onScroll={track}>
      <nav aria-label="Mục lục">
        <strong>Kiến trúc</strong>
        <select
          aria-label="Mục lục"
          value={active}
          onChange={
            /** Navigate on phones. @returns Nothing. */ ({ target }) =>
              panel.current
                ?.querySelector('#' + target.value)
                ?.scrollIntoView({ behavior: preferredScrollBehavior() })
          }
        >
          {chapters.map(
            /** Label a chapter. @returns Option. */ ({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ),
          )}
        </select>
        {chapters.map(
          /** Link to a chapter without hijacking the hash router. @returns Chapter button. */ ({
            id,
            title,
          }) => (
            <button
              key={id}
              aria-current={id === active ? 'location' : undefined}
              onClick={
                /** Jump within the reader. @returns Nothing. */ () =>
                  panel.current
                    ?.querySelector('#' + id)
                    ?.scrollIntoView({ behavior: preferredScrollBehavior() })
              }
            >
              {title}
            </button>
          ),
        )}
      </nav>
      <main ref={panel} onScroll={track}>
        {chapters.map(
          /** Render a chapter and its diagrams. @param chapter Handbook entry. @returns Section. */ (
            chapter,
          ) => (
            <section id={chapter.id} key={chapter.id}>
              {chapter.id === 'intro' ? (
                <>
                  <h1>{chapter.title}</h1>
                  <small>
                    Chọn thành phần để khám phá hoặc phát từng luồng minh họa.
                  </small>
                  <ArchitectureMap openApi={openApi} />
                  <div className="lab-stats">
                    <div>
                      <strong>6</strong>Bounded Contexts
                    </div>
                    <div>
                      <strong>9</strong>PostgreSQL Advisory Locks
                    </div>
                    <div>
                      <strong>
                        16 <small>/ 8,5 s</small>
                      </strong>
                      Pumi Tools / giới hạn mỗi lượt
                    </div>
                    <div>
                      <strong>Zero-Trust</strong>Draft Card
                    </div>
                  </div>
                </>
              ) : (
                <h2>{chapter.title}</h2>
              )}
              <p>{chapter.text}</p>
              {chapter.id === 'locks' && (
                <div className="lab-registry">
                  {ADVISORY_LOCKS.map(
                    /** Show namespace and scope. @param lock Registry item. @returns Namespace row. */ (
                      lock,
                    ) => (
                      <div key={lock.id}>
                        <code>#{lock.id}</code>
                        <b>{lock.name}</b>
                        <span>{lock.scope}</span>
                      </div>
                    ),
                  )}
                </div>
              )}
              {chapter.figures.map(
                /** Open original diagram in the viewer. @returns Figure with zoom control. */ ([
                  url,
                  title,
                ]) => (
                  <button
                    className="lab-figure"
                    key={url}
                    onClick={
                      /** Reset zoom when changing figure. @returns Nothing. */ () => {
                        setImage({ url, title });
                        setZoom(100);
                        dialog.current?.showModal();
                      }
                    }
                  >
                    <img src={url} alt={title} />
                    <span>
                      {title}
                      <b>＋ Phóng to</b>
                    </span>
                  </button>
                ),
              )}
            </section>
          ),
        )}
      </main>
      <dialog ref={dialog} className="lab-zoom" aria-label={image.title}>
        <div>
          <strong>{image.title}</strong>
          <button
            aria-label="Thu nhỏ"
            disabled={zoom <= 50}
            onClick={
              /** Zoom out. @returns Nothing. */ () => setZoom(zoom - 25)
            }
          >
            −
          </button>
          {zoom}%
          <button
            aria-label="Phóng to"
            disabled={zoom >= 400}
            onClick={/** Zoom in. @returns Nothing. */ () => setZoom(zoom + 25)}
          >
            ＋
          </button>
          <button
            aria-label="Đóng"
            onClick={
              /** Restore reader. @returns Nothing. */ () =>
                dialog.current?.close()
            }
          >
            ×
          </button>
        </div>
        <div key={image.url}>
          {image.url && (
            <img
              src={image.url}
              alt={image.title}
              style={{ width: zoom + '%' }}
            />
          )}
        </div>
      </dialog>
    </div>
  );
}
