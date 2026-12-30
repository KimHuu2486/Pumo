/** Purpose: Explain verified Pumo boundaries with the original engineering diagrams. */
import { useRef, useState } from 'react';
import { ArchitectureMap } from './ArchitectureMap';
import type { Endpoint } from './api-catalog';
import architecture from '../../../../docs/assets/pumo-architecture.png';
import model from '../../../../docs/assets/pumo-data-model.png';
import webhook from '../../../../docs/assets/pumo-sepay-webhook.png';
import workflow from '../../../../docs/assets/pumo-ai-workflow.png';
import loop from '../../../../docs/assets/pumo-agentic-loop.png';
import trust from '../../../../docs/assets/pumo-zero-trust-sequence.png';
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
    id: 'locks',
    title: '9 Advisory Locks & Idempotency',
    text: 'Hai lệnh cùng sửa số dư của một người dùng phải lần lượt đi qua khóa Owner (#0) trong giao dịch PostgreSQL. Nếu mất phản hồi sau khi ghi, client gửi lại cùng requestId. Cặp người dùng và mã yêu cầu giúp nhận ra lần ghi trước. Khóa #91 và #97 có hiệu lực theo phiên cho worker và migration.',
    figures: [],
  },
  {
    id: 'sepay',
    title: 'Đối soát SePay Webhook',
    text: 'API xác thực khóa webhook của chủ kết nối, khớp số tài khoản và tài khoản ảo rồi đối chiếu mã biến động trên từng ví. SePay cung cấp biến động, không cung cấp số dư chuẩn. Pumo bỏ qua trường accumulated và dùng mốc số dư đã xác nhận để đối soát.',
    figures: [[webhook, 'Từ webhook SePay đến giao dịch đã đối soát']],
  },
  {
    id: 'pumi',
    title: 'Vòng lặp Zero-Trust Pumi AI',
    text: 'PumiAgentLoop giới hạn mỗi lượt ở 8,5 giây. Agent đề nghị gọi công cụ, còn .NET kiểm tra danh sách 15 công cụ và thực thi theo phiên người dùng. PumiFactSheet kiểm tra số liệu trong câu trả lời. Với yêu cầu ghi chi, Pumi tạo thẻ nháp và chờ bạn xác nhận.',
    figures: [
      [workflow, 'Luồng nhận diện và xử lý yêu cầu'],
      [loop, 'Vòng lặp công cụ của Pumi'],
      [trust, 'Từ đề xuất đến xác nhận ghi sổ'],
    ],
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
                        15 <small>/ 8,5 s</small>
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
