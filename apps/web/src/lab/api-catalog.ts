/** Purpose: Describe the Core API from HTTP adapters and the .NET OpenAPI export and read every Pumi operation from the checked-in OpenAPI contract. */
import { additionalCore } from './core-reference';
import spec from '../../../pumi-agent/contracts/v1/openapi.json';

type Fields = Record<string, string>;
export interface Endpoint {
  group: string;
  method: 'POST' | 'GET' | 'PUT' | 'DELETE';
  path: string;
  title: string;
  description: string;
  lock?: string;
  rule?: string;
  request?: Fields;
  response?: Fields;
  query?: Fields;
  body?: unknown;
  result?: unknown;
  errors?: Fields;
  headers?: Fields;
  binary?: boolean;
  auth?: 'session' | 'moderator' | 'public' | 'sepay' | 'xepay';
  extraHeaders?: Fields;
  status?: number;
  multipart?: boolean;
  imageResponse?: boolean;
  scalar?: string;
  sandbox?: boolean;
}
const id = 'c8248254-e76a-49fc-bef9-3da5bc5af530';
const requestId = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const sourceWalletId = 'b677abc8-f6ff-4a18-a56a-54c6d6bb6504';
const purposeWalletId = 'fe5874ca-cde8-4a5b-a7d7-33d215c9fca6';
const today = '2026-11-11';
const note = 'Ăn trưa';
const text = 'Ăn trưa 45.000 tiền mặt';
const occurredAt = today + 'T12:00:00+07:00';
const amountVnd = 45000;
const fields = {
  sourceWalletId: 'UUID',
  purposeWalletId: 'UUID?',
  amountVnd: 'int64 · VND',
  occurredAt: 'date-time',
  note: 'string?',
};
const transaction = {
  sourceWalletId,
  purposeWalletId,
  amountVnd,
  occurredAt,
  note,
};
const entry = {
  id,
  ...transaction,
  isExpense: true,
  providerEventId: null,
  isClassified: true,
  transferId: null,
  goalId: null,
};
const entryFields = {
  id: 'UUID',
  ...fields,
  isExpense: 'boolean',
  providerEventId: 'string?',
  isClassified: 'boolean',
  transferId: 'UUID?',
  goalId: 'UUID?',
};
const owner = '#0 Owner';
const retry =
  'Giữ nguyên requestId và nội dung khi gửi lại. Đổi nội dung với cùng mã có thể trả về 422.';
const draft = {
  id,
  amountVnd,
  isExpense: true,
  cancelled: false,
  transactionId: null,
  note,
  occurredDate: today,
  sourceWalletId,
  purposeWalletId,
  goalId: null,
  receiptDate: null,
  merchant: null,
  expiresAt: null,
  missingFields: [],
  candidateSourceWallets: [],
  candidatePurposeWallets: [],
  candidateGoals: [],
};
const draftFields = {
  id: 'UUID',
  amountVnd: 'int64?',
  isExpense: 'boolean?',
  cancelled: 'boolean',
  transactionId: 'UUID?',
  receiptDate: 'date?',
  merchant: 'string?',
  expiresAt: 'date-time?',
  note: 'string?',
  occurredDate: 'date?',
  sourceWalletId: 'UUID?',
  purposeWalletId: 'UUID?',
  goalId: 'UUID?',
  missingFields: 'string[]?',
  candidateSourceWallets: 'array',
  candidatePurposeWallets: 'array',
  candidateGoals: 'array',
};
const ledger = '/api/v1/ledger/transactions';
const planning = '/api/v1/planning/periods';
const pumi = '/api/v1/pumi/drafts';
const period = { startOn: '2026-11-01', endOnExclusive: '2026-12-01' };
const invalid = { 422: 'Dữ liệu không hợp lệ hoặc vi phạm quy tắc nghiệp vụ' };
const missing = { 404: 'Không tìm thấy tài nguyên' };
const curated: Endpoint[] = [
  {
    group: 'Ledger',
    method: 'POST',
    path: ledger,
    title: 'Ghi giao dịch',
    description:
      'Ghi một khoản thu hoặc chi vào ví nguồn. Số tiền là số nguyên dương theo VND. Trường isExpense xác định chiều biến động.',
    lock: owner,
    rule: retry,
    request: { requestId: 'UUID', ...fields, isExpense: 'boolean' },
    body: { requestId, ...transaction, isExpense: true },
    response: entryFields,
    result: entry,
    errors: invalid,
  },
  {
    group: 'Ledger',
    method: 'GET',
    path: ledger,
    title: 'Liệt kê giao dịch',
    description:
      'Đọc lịch sử theo thời điểm phát sinh mới nhất, sau đó theo mã giao dịch.',
    query: {
      limit: '1–200 · mặc định 50',
      offset: '≥ 0 · mặc định 0',
      isClassified: 'boolean · tùy chọn',
    },
    response: entryFields,
    result: [entry],
  },
  {
    group: 'Ledger',
    method: 'PUT',
    path: ledger + '/{id}',
    title: 'Sửa giao dịch',
    description:
      'Cập nhật giao dịch thủ công đủ điều kiện, bao gồm đổi ví nguồn nếu cần.',
    lock: owner,
    request: { ...fields, sourceWalletId: 'UUID · tùy chọn' },
    body: transaction,
    response: entryFields,
    result: entry,
    errors: { ...missing, ...invalid },
  },
  {
    group: 'Ledger',
    method: 'DELETE',
    path: ledger + '/{id}',
    title: 'Xóa giao dịch',
    description:
      'Xóa mềm giao dịch thủ công đủ điều kiện và hoàn lại biến động số dư.',
    lock: owner,
    errors: { ...missing, ...invalid },
  },
  {
    group: 'Ledger',
    method: 'POST',
    path: '/api/v1/ledger/internal-transfers/manual',
    title: 'Chuyển nội bộ',
    description:
      'Chuyển giữa hai ví nguồn thủ công. Cặp giao dịch không làm thay đổi tổng tài sản.',
    lock: owner,
    rule: retry,
    request: {
      requestId: 'UUID',
      fromWalletId: 'UUID',
      toWalletId: 'UUID',
      amountVnd: 'int64 · VND',
      occurredAt: 'date-time',
      note: 'string?',
    },
    body: {
      requestId,
      fromWalletId: sourceWalletId,
      toWalletId: id,
      amountVnd,
      occurredAt,
      note: null,
    },
    response: { transferId: 'UUID' },
    result: { transferId: purposeWalletId },
    errors: invalid,
  },
  {
    group: 'Planning',
    method: 'GET',
    path: planning,
    title: 'Kỳ ngân sách',
    description: 'Liệt kê các kỳ ngân sách. Ngày kết thúc không thuộc kỳ.',
    response: { id: 'UUID', startOn: 'date', endOnExclusive: 'date' },
    result: [{ id, ...period }],
  },
  {
    group: 'Planning',
    method: 'POST',
    path: planning + '/{id}/allocations',
    title: 'Phân bổ ngân sách',
    description:
      'Chuyển tiền giữa hai mục đích trong kỳ. Giá trị null ở một đầu biểu thị phần chưa phân bổ.',
    lock: owner,
    rule: retry,
    request: {
      requestId: 'UUID',
      fromPurposeId: 'UUID?',
      toPurposeId: 'UUID?',
      amountVnd: 'int64 · VND',
    },
    body: {
      requestId,
      fromPurposeId: null,
      toPurposeId: purposeWalletId,
      amountVnd: 200000,
    },
    response: {
      periodId: 'UUID',
      startOn: 'date',
      endOnExclusive: 'date',
      confirmedBalanceVnd: 'int64',
      availableVnd: 'int64',
      shortfallVnd: 'int64',
      lines: 'BudgetLine[]',
    },
    result: {
      periodId: id,
      ...period,
      confirmedBalanceVnd: 1000000,
      availableVnd: 800000,
      shortfallVnd: 0,
      lines: [
        {
          purposeId: purposeWalletId,
          allocatedVnd: 200000,
          spentVnd: 0,
          remainingVnd: 200000,
        },
      ],
    },
    errors: invalid,
  },
  {
    group: 'Recurring',
    method: 'GET',
    path: '/api/v1/recurring/schedules',
    title: 'Lịch định kỳ',
    description: 'Đọc các lịch thu chi đang hoạt động hoặc tạm ngưng.',
    response: {
      id: 'UUID',
      name: 'string',
      expectedAmountVnd: 'int64',
      isExpense: 'boolean',
      frequency: 'daily | weekly | monthly | yearly',
      interval: 'integer',
      firstDueOn: 'date',
      nextDueOn: 'date',
      status: 'string',
      expectedSourceId: 'UUID?',
      suggestedPurposeId: 'UUID?',
      requiredGoalId: 'UUID?',
    },
    result: [
      {
        id,
        name: 'Internet',
        expectedAmountVnd: 200000,
        isExpense: true,
        frequency: 'monthly',
        interval: 1,
        firstDueOn: today,
        nextDueOn: today,
        status: 'active',
        expectedSourceId: null,
        suggestedPurposeId: null,
        requiredGoalId: null,
      },
    ],
  },
  {
    group: 'Notifications',
    method: 'PUT',
    path: '/api/v1/notifications/read',
    title: 'Đánh dấu đã đọc',
    description:
      'Truyền mã thông báo hoặc null để đánh dấu toàn bộ hộp thư đã đọc.',
    lock: '#23 Notification',
    rule: 'Áp dụng lại cùng trạng thái đã đọc.',
    request: { notificationId: 'UUID?' },
    body: { notificationId: id },
  },
  {
    group: 'Identity',
    method: 'GET',
    path: '/api/v1/identity/profile',
    title: 'Hồ sơ hiện tại',
    description: 'Đọc hồ sơ của tài khoản được xác thực từ phiên hiện tại.',
    response: {
      id: 'UUID',
      email: 'string',
      name: 'string',
      role: 'User | Mod',
      locked: 'boolean',
      google: 'boolean',
      hasPassword: 'boolean',
      avatarUpdatedAt: 'date-time?',
    },
    result: {
      id,
      email: 'member@example.com',
      name: 'An',
      role: 'User',
      locked: false,
      google: false,
      hasPassword: true,
      avatarUpdatedAt: null,
    },
  },
  {
    group: 'SePay',
    method: 'GET',
    path: '/api/v1/sepay/status',
    title: 'Trạng thái kết nối',
    description: 'Đọc cấu hình OAuth và trạng thái đăng ký webhook đã lưu.',
    response: {
      oAuthEnabled: 'boolean',
      xePayEnabled: 'boolean',
      connected: 'boolean',
      connectedAt: 'date-time?',
      webhookRegistered: 'boolean',
    },
    result: {
      oAuthEnabled: true,
      xePayEnabled: false,
      connected: false,
      connectedAt: null,
      webhookRegistered: false,
    },
  },
  {
    group: 'Pumi',
    method: 'POST',
    path: pumi + '/text',
    title: 'Tạo nháp từ văn bản',
    description:
      'Trích xuất thông tin giao dịch để người dùng kiểm tra trước khi ghi sổ.',
    rule: retry,
    request: { requestId: 'UUID', text: 'string' },
    body: { requestId, text },
    response: draftFields,
    result: draft,
    errors: { ...invalid, 429: 'Vượt hạn mức', 502: 'Lỗi dịch vụ AI' },
  },
  {
    group: 'Pumi',
    method: 'PUT',
    path: pumi + '/{id}/confirmation',
    title: 'Xác nhận bản nháp',
    description:
      'Ghi giao dịch sau khi người dùng kiểm tra ví, số tiền và thời điểm.',
    lock: owner,
    rule: 'Nháp đã xác nhận trả về transactionId hiện có. Nháp đã hủy bị từ chối.',
    request: { ...fields, isExpense: 'boolean', goalId: 'UUID?' },
    body: { ...transaction, isExpense: true, goalId: null },
    response: draftFields,
    result: { ...draft, transactionId: requestId },
    errors: { ...invalid, ...missing },
  },
];

// The local adapter is opt-in. Newly documented operations never gain write access automatically.
const supported = new Set([
  'GET ledger/source-wallets',
  'POST ledger/source-wallets',
  'PUT ledger/source-wallets/{id}',
  'POST ledger/source-wallets/{id}/archive',
  'POST ledger/source-wallets/{id}/restore',
  'GET ledger/purpose-wallets',
  'POST ledger/purpose-wallets',
  'PUT ledger/purpose-wallets/{id}',
  'PUT ledger/purpose-wallets/{id}/status',
  'GET ledger/report',
  'GET planning/periods/{id}',
  'GET planning/periods/{id}/allocations',
  'GET planning/goals',
  'POST planning/goals',
  'PUT planning/goals/{id}',
  'POST planning/goals/{id}/savings',
  'POST planning/goals/{id}/close',
  'DELETE planning/goals/{id}',
  'GET recurring/occurrences',
  'GET pumi/drafts/{id}',
  'POST pumi/drafts/{id}/cancel',
]);
export const core: Endpoint[] = [
  ...curated.map(
    /** Keep the existing sandbox operations. @param e Curated entry. @returns Tagged entry. */ (
      e,
    ) => ({ ...e, sandbox: e.group !== 'SePay' }),
  ),
  ...additionalCore.map(
    /** Explicitly allow local routes. @param e Core operation. @returns Tagged entry. */ (
      e,
    ) => ({
      ...e,
      sandbox: supported.has(e.method + ' ' + e.path.replace('/api/v1/', '')),
    }),
  ),
];

interface Schema {
  type: string | string[];
  format?: string;
  enum?: string[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  maxLength?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
}
/** Flatten the nested object/array properties in StepRequest without losing nullability. @param schema OpenAPI object. @param prefix Parent path. @returns Typed fields. */
function properties(schema: Schema, prefix = ''): Fields {
  const rows: Fields = {};
  for (const [key, value] of Object.entries(schema.properties ?? {})) {
    const name = prefix + key;
    const type = Array.isArray(value.type)
      ? value.type.join(' | ')
      : value.type;
    const limits = [
      value.format,
      value.enum?.join(' | '),
      value.maxLength && '≤ ' + value.maxLength + ' ký tự',
      value.maxItems && '≤ ' + value.maxItems + ' mục',
      value.minimum && '≥ ' + value.minimum,
      value.maximum && '≤ ' + value.maximum,
      !schema.required?.includes(key) && 'tùy chọn',
    ].filter(Boolean);
    rows[name] = [type, ...limits].join(' · ');
    if (value.properties) Object.assign(rows, properties(value, name + '.'));
    if (value.items?.properties)
      Object.assign(rows, properties(value.items, name + '[].'));
  }
  return rows;
}
const examples = {
  interpret: {
    title: 'Phân tích ý định',
    body: {
      text,
      today,
      sourceWalletNames: ['Tiền mặt'],
      purposeWalletNames: ['Ăn uống'],
      goalNames: [],
    },
    result: {
      intent: 'transaction',
      amountVnd,
      isExpense: true,
      occurredDate: today,
      note,
      sourceWalletHint: 'Tiền mặt',
      purposeOrGoalHint: 'Ăn uống',
      firstFrom: null,
      firstTo: null,
      secondFrom: null,
      secondTo: null,
      clarifyReason: null,
    },
  },
  recognizeText: {
    title: 'Nhận diện văn bản',
    body: { text },
    result: { amountVnd, isExpense: true },
  },
  recognizeReceipt: {
    title: 'Nhận diện hóa đơn',
    body: undefined,
    result: { amountVnd, isExpense: true, date: today, merchant: null },
  },
  narrate: {
    title: 'Diễn đạt câu trả lời',
    body: { kind: 'answer', text: 'Bạn đã chi [[1]].', names: [] },
    result: { text: 'Bạn đã chi [[1]].' },
  },
  agentStep: {
    title: 'Một bước suy luận',
    body: {
      today,
      messages: [{ role: 'user', text: 'Xin chào', calls: null }],
      style: null,
      tools: [],
    },
    result: { toolCalls: [], text: 'Chào bạn!' },
  },
};
/** Resolve an OpenAPI component reference. @param collection Local components. @param ref JSON pointer. @returns Referenced definition. */
function resolve<T>(collection: Record<string, T>, ref: string): T {
  const value = collection[ref.slice(ref.lastIndexOf('/') + 1)];
  if (!value) throw new Error('Unknown OpenAPI reference ' + ref);
  return value;
}
export const agent: Endpoint[] = [];
for (const [path, { post }] of Object.entries(spec.paths)) {
  const sample = examples[post.operationId as keyof typeof examples];
  const content = post.requestBody.content;
  const binary = 'image/png' in content;
  const success = post.responses['200'];
  const errors: Fields = {},
    headers: Fields = {};
  for (const [code, res] of Object.entries(post.responses)) {
    if ('$ref' in res)
      errors[code] = resolve(spec.components.responses, res.$ref).description;
  }
  for (const parameter of post.parameters) {
    const { name, schema } = resolve(
      spec.components.parameters,
      parameter.$ref,
    );
    headers[name] =
      schema.type + ('format' in schema ? ' · ' + schema.format : '');
  }
  agent.push({
    ...sample,
    path,
    group: 'Pumi Agent',
    method: 'POST',
    binary,
    headers,
    errors,
    description: post.operationId + ' · ' + success.description,
    rule: 'X-Pumi-Operation-Id định danh lượt xử lý. Agent không ghi sổ.',
    request: binary
      ? {
          image:
            Object.keys(content).join(' | ') +
            ' · ≤ ' +
            content['image/png'].schema['x-max-bytes'] +
            ' bytes',
        }
      : properties(
          resolve(
            spec.components.schemas,
            content['application/json'].schema.$ref,
          ),
        ),
    response: properties(
      resolve(
        spec.components.schemas,
        success.content['application/json'].schema.$ref,
      ),
    ),
  });
}
