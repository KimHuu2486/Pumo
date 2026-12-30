/** Purpose: Describe success paths from the Lab contracts and Pumo module boundaries, without network activity. */
import type { Endpoint } from './api-catalog';

export interface Exchange {
  from: string;
  to: string;
  label: string;
  detail: string;
}
const modules: Record<string, string> = {
  Moderation: 'Identity',
  SePay: 'Ledger',
  XePay: 'Ledger',
};
const db = 'PostgreSQL';
const api = '.NET API';
const ai = 'Pumi Agent';
/** Explain what crosses the API boundary. @param e Operation. @returns Request summary. */
function input(e: Endpoint) {
  const parts = [e.method + ' ' + e.path];
  if (e.binary) parts.push('PNG / JPEG');
  else if (e.multipart) parts.push('multipart/form-data');
  else if (e.request)
    parts.push(
      'JSON · ' +
        Object.keys(e.request)
          .filter(
            /** Keep outer fields. @param k Property. @returns Top level. */ (
              k,
            ) => !k.includes('.'),
          )
          .join(', '),
    );
  if (e.query) parts.push('Query · ' + Object.keys(e.query).join(', '));
  return parts.join(' — ');
}
/** Derive one logical journey for a particular method and path. @param e Selected operation. @returns Ordered messages. */
export function apiFlow(e: Endpoint): Exchange[] {
  const { path, group, method, auth } = e;
  const hook = auth === 'sepay' || auth === 'xepay';
  const health = group === 'Health';
  const caller = e.headers
    ? 'Pumi'
    : hook
      ? group
      : health
        ? 'Probe'
        : 'Client';
  const host = e.headers ? ai : api;
  const owner = modules[group] ?? group;
  const steps: Exchange[] = [];
  /** Append a logical message. @param from Sender. @param to Receiver. @param label Summary. @param detail Explanation. @returns Nothing. */
  function add(from: string, to: string, label: string, detail: string) {
    steps.push({ from, to, label, detail });
  }
  add(caller, host, method + ' · ' + e.title, input(e));
  if (e.headers) {
    add(
      ai,
      ai,
      'Kiểm tra yêu cầu nội bộ',
      'Kiểm tra Bearer service token, X-Pumi-Operation-Id và thời hạn xử lý.',
    );
    add(
      ai,
      ai,
      e.title,
      e.description + ' Agent không truy cập PostgreSQL hay ghi sổ.',
    );
  } else if (health) {
    if (path.endsWith('/ready'))
      add(
        api,
        db,
        'Kiểm tra kết nối',
        'Kiểm tra khả năng truy cập cơ sở dữ liệu. Thiếu cấu hình hoặc kết nối thất bại sẽ trả 503.',
      );
    else add(api, api, 'Kiểm tra dịch vụ', e.description);
  } else {
    if (!hook && auth !== 'public')
      add(
        api,
        'Identity',
        auth === 'moderator' ? 'Kiểm tra quyền Mod' : 'Xác thực phiên',
        auth === 'moderator'
          ? 'Chỉ cho phép phiên có quyền kiểm duyệt.'
          : 'Xác định người dùng từ phiên đã xác thực trước khi xử lý yêu cầu.',
      );
    if (hook)
      add(
        api,
        'Ledger',
        auth === 'sepay' ? 'Kiểm tra khóa webhook' : 'Kiểm tra chữ ký XePay',
        auth === 'sepay'
          ? 'Khớp khóa webhook với chủ kết nối trong đường dẫn.'
          : 'Xác minh chữ ký X-XePay-Signature trước khi nhận biến động.',
      );
    const entry = hook
      ? 'Ledger'
      : owner === 'Identity' && auth !== 'public'
        ? 'Identity'
        : api;
    add(entry, owner, e.title, e.description);
    if (group === 'Pumi') {
      if (path.endsWith('/confirmation'))
        add(
          'Pumi',
          'Ledger',
          'Ghi sổ sau xác nhận',
          'Kiểm tra bản nháp và liên kết với giao dịch. Nếu đã xác nhận, trả lại kết quả đã ghi.',
        );
      else if (/\/drafts\/(text|receipt)$/.test(path)) {
        add(
          'Pumi',
          ai,
          'Nhận diện · tùy chọn',
          'Nếu bật Python Agent, gọi /internal/v1/recognize/' +
            path.split('/').at(-1) +
            '. Mặc định .NET xử lý nhận diện.',
        );
        add(
          ai,
          'Pumi',
          'Kiểm tra đề xuất',
          'Kiểm tra dữ liệu nhận diện và tạo bản nháp. Chưa phát sinh giao dịch.',
        );
      } else if (path.includes('/assistant/')) {
        add(
          'Pumi',
          ai,
          'Phân tích · tùy chọn',
          'Khi bật Agent, .NET chỉ cung cấp ngữ cảnh được phép và kiểm soát công cụ.',
        );
        add(
          ai,
          'Pumi',
          'Kiểm tra câu trả lời',
          'Pumi kiểm tra dữ kiện trước khi trả kết quả cho người dùng.',
        );
      }
    }
    if (group === 'Planning' && /\/(linked-)?expenses(\/|$)/.test(path))
      add(
        owner,
        'Ledger',
        'Đối chiếu khoản chi',
        'Liên kết thay đổi của mục tiêu với khoản chi tương ứng trên sổ.',
      );
    if (
      group === 'Recurring' &&
      /\/(confirmation|classify-and-confirm|record-and-confirm)$/.test(path)
    )
      add(
        owner,
        'Ledger',
        'Đối chiếu giao dịch',
        'Kiểm tra mối liên hệ giữa lần đến hạn và giao dịch của cùng chủ tài khoản.',
      );
    if (
      (group === 'XePay' || group === 'SePay') &&
      !hook &&
      /\/(sync|accounts|links|complete|heal)$/.test(path)
    )
      add(
        'Ledger',
        group,
        'Trao đổi với ' + group,
        'Sử dụng kết nối của chủ tài khoản để thực hiện thao tác với nhà cung cấp.',
      );
    if (path.endsWith('/identity/google'))
      add(
        'Identity',
        'Google',
        'Xác minh danh tính',
        'Kiểm tra thông tin xác thực Google trước khi cấp phiên.',
      );
    if (!/\/(google\/config|oauth\/start|session-cookie)$/.test(path)) {
      const dataOwner = steps.at(-1)?.to === 'Ledger' ? 'Ledger' : owner;
      const read = method === 'GET';
      const label = read
        ? 'Đọc dữ liệu'
        : hook
          ? 'Đối chiếu mã biến động'
          : e.request?.requestId
            ? 'Kiểm tra requestId'
            : 'Xử lý dữ liệu';
      const detail = hook
        ? 'Nhận diện biến động theo ví để tránh ghi trùng.'
        : read
          ? 'Đọc dữ liệu phục vụ “' +
            e.title +
            '” trong phạm vi quyền của phiên.'
          : e.request?.requestId
            ? 'Đối chiếu requestId trước khi ghi. ' +
              (e.rule ?? 'Gửi lại cùng nội dung để tránh ghi trùng.')
            : 'Thao tác “' +
              e.title +
              '” tuân theo quy tắc của ' +
              dataOwner +
              '.';
      add(dataOwner, db, label, detail);
      if (e.request?.requestId && !read && !hook) {
        add(
          db,
          dataOwner,
          'Kết quả mới hoặc đã lưu',
          'Nếu cùng mã và nội dung đã được xử lý, dùng lại kết quả để tránh ghi trùng. Khi mã được dùng với nội dung khác, thao tác có thể bị từ chối.',
        );
      }
    }
  }
  const code =
    e.status ?? (e.result !== undefined || e.imageResponse ? 200 : 204);
  const format =
    code === 204
      ? 'No Content'
      : e.imageResponse
        ? 'Ảnh'
        : (e.scalar ?? (Array.isArray(e.result) ? 'JSON[]' : 'JSON'));
  const keys = Object.keys(e.response ?? {}).filter(
    /** Skip child paths. @param key Field. @returns Top level. */ (key) =>
      !key.includes('.'),
  );
  add(
    host,
    caller,
    code + ' · ' + format,
    code === 204
      ? 'Thành công, không có nội dung phản hồi.'
      : keys.length
        ? 'Trường phản hồi · ' + keys.join(', ')
        : 'Phản hồi · ' + format,
  );
  return steps;
}
