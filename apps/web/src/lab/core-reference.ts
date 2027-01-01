/** Purpose: Render the remaining .NET OpenAPI contracts, including responses specified in the endpoint handlers. */
import snapshot from './core-contracts.json';
import type { Endpoint } from './api-catalog';

type Fields = Record<string, string>;
interface Operation {
  method: string;
  path: string;
  title: string;
  description: string;
  input?: string;
  output?: string;
  status?: number;
  query?: Fields;
}
const schemas: Record<string, Fields> = snapshot.schemas;
const groups: Record<string, string> = {
  ledger: 'Ledger',
  planning: 'Planning',
  recurring: 'Recurring',
  identity: 'Identity',
  mod: 'Moderation',
  notifications: 'Notifications',
  pumi: 'Pumi',
  sepay: 'SePay',
  xepay: 'XePay',
};
const uuid = 'b677abc8-f6ff-4a18-a56a-54c6d6bb6504';
const other = 'fe5874ca-cde8-4a5b-a7d7-33d215c9fca6';
const values: Record<string, unknown> = {
  email: 'member@example.com',
  role: 'User',
  deviceLabel: 'Trình duyệt',
  name: 'Minh',
  accountId: 'example-account',
  accessToken: '<JWT>',
  credential: '<GOOGLE_CREDENTIAL>',
  password: '<PASSWORD>',
  currentPassword: '<CURRENT_PASSWORD>',
  newPassword: '<NEW_PASSWORD>',
  code: '<CODE>',
  redirectUri: 'https://example.com/callback',
  state: '<STATE>',
  codeVerifier: '<CODE_VERIFIER>',
  authorizeUrl: '<AUTHORIZE_URL>',
  clientId: '<CLIENT_ID>',
  institution: 'XePay',
  accountNumber: '0000000000',
  transferType: 'in',
  transferAmount: 45000,
  kind: 'budget',
  status: 'active',
  targetType: 'purpose',
  color: '#00583B',
  icon: 'cash',
  sourceType: 'cash',
  openingBalanceVnd: 500000,
  balanceVnd: 500000,
  isActive: true,
  isExpense: true,
  conditionActive: true,
  completed: true,
  emailEnabled: true,
  amount: 200000,
  amountVnd: 45000,
  expectedAmountVnd: 200000,
  targetVnd: 5000000,
  note: 'Ăn trưa',
  text: 'Tháng này tôi đã chi bao nhiêu?',
  mimeType: 'image/jpeg',
  image: '<BASE64_IMAGE>',
  file: '<AVATAR_FILE>',
  frequency: 'monthly',
  interval: 1,
  cycle: 'monthly',
  cadence: 'month',
  priority: 1,
  auto: true,
  address: 'minh-ban',
  length: 'medium',
  nudge: 'gentle',
  reason: '<REASON>',
  decision: '<DECISION>',
  startOn: '2026-11-01',
  endOnExclusive: '2026-12-01',
  effectiveFrom: '2026-11-01',
  firstFrom: '2026-10-01',
  firstTo: '2026-10-31',
  secondFrom: '2026-11-01',
  secondTo: '2026-11-11',
  success: true,
  database: 'ok',
  message: '<MESSAGE>',
  title: '<TITLE>',
  readAt: null,
  requestId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
};
const samples: Record<string, Record<string, unknown>> = {
  Health: { status: 'ok' },
  Readiness: { status: 'ok', commit: null },
  CreateSourceWalletRequest: { name: 'Tiền mặt' },
  UpdateWalletRequest: {
    name: 'Ví chính',
    confirmedBalanceVnd: null,
    isActive: null,
    sourceType: null,
    color: null,
    icon: null,
  },
  CreatePurposeWalletRequest: { name: 'Ăn uống' },
  CreateGoalRequest: { name: 'Quỹ dự phòng', icon: 'target' },
  UpdateGoalRequest: { name: 'Quỹ dự phòng', icon: 'target' },
  GoalSummary: { name: 'Quỹ dự phòng', icon: 'target' },
  CreateScheduleRequest: { name: 'Internet' },
  SetScheduleStatusRequest: { status: 'paused' },
  ConfirmOccurrenceRequest: { assignGoalId: null },
  RecordForOccurrenceRequest: { goalId: null },
  PumiAssistantResponse: { kind: 'answer', message: '<ANSWER>' },
  PumiInsightsResponse: { items: [] },
  SetPurposeStatusRequest: { isActive: false },
  LockAccountRequest: { locked: true },
  ClassifyTransactionRequest: { purposeWalletId: other },
  PairTransferRequest: { incomingId: other },
  CreateCounterpartRequest: { manualWalletId: other },
  LinkBankAccountRequest: { name: 'Ngân hàng', initialBalanceVnd: 500000 },
  SePayEvent: { id: '123456', content: 'Chuyển tiền' },
  BankMovement: { id: 'event-1', hasAuthoritativeBalance: true },
};
/** Build illustrative values without using account or device data. @param type Schema name. @param key Property. @param parent Declaring schema. @returns JSON example. */
function sample(type: string, key = '', parent = ''): unknown {
  const custom = samples[parent];
  if (custom && Object.hasOwn(custom, key)) return custom[key];
  if (type === 'UUID' || type === 'UUID?') {
    if (key === 'requestId') return values.requestId;
    if (type.endsWith('?')) return null;
    return key === 'purposeWalletId' || key === 'targetId' ? other : uuid;
  }
  if (Object.hasOwn(values, key)) return values[key];
  if (type.endsWith('?')) return null;
  if (type.endsWith('[]')) return [sample(type.slice(0, -2))];
  if (type === 'date') return '2026-11-11';
  if (type === 'date-time') return '2026-11-11T09:00:00+07:00';
  if (type === 'boolean') return false;
  if (['int32', 'int64', 'double'].includes(type))
    return key.endsWith('Vnd') ? 45000 : 1;
  if (!schemas[type]) return '<' + key + '>';
  const result: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(schemas[type]))
    result[field] = sample(value, field, type);
  return result;
}
/** Show nested request fields for composite types such as BudgetPlan. @param type Top level schema. @returns Field names and types. */
function fields(type?: string): Fields | undefined {
  if (!type) return;
  const root = schemas[type.replace(/\[\]$/, '')];
  if (!root) return;
  const rows: Fields = {};
  for (const [key, value] of Object.entries(root)) {
    rows[key] = value;
    const nested = schemas[value.replace(/\?$/, '').replace(/\[\]$/, '')];
    if (nested && !value.endsWith('?'))
      for (const [sub, child] of Object.entries(nested)) {
        rows[key + (value.endsWith('[]') ? '[].' : '.') + sub] = child;
      }
  }
  return rows;
}
/** Resolve access requirements separately from the agent's internal headers. @param path Route. @returns Required authentication. */
function access(path: string) {
  if (
    path.startsWith('/health') ||
    /^\/api\/v1\/identity\/google(?:\/config)?$/.test(path) ||
    /^\/api\/v1\/identity\/(registration|password\/reset|login)(\/|$)/.test(
      path,
    )
  )
    return 'public';
  if (path.includes('/mod/')) return 'moderator';
  if (path.includes('/sepay/webhook/')) return 'sepay';
  if (path.endsWith('/xepay/webhook')) return 'xepay';
  return 'session';
}
/** Attach examples and explicit success metadata to one operation. @param operation Verified path and model references. @returns Reference entry. */
function describe(operation: Operation): Endpoint {
  const { path, input, output, method, query, status, title, description } =
    operation;
  if (
    method !== 'GET' &&
    method !== 'POST' &&
    method !== 'PUT' &&
    method !== 'DELETE'
  )
    throw new Error('Unsupported method');
  const group = groups[path.split('/')[3]!] ?? 'Health';
  const auth = access(path);
  const request = fields(input);
  const response = fields(output);
  const body = input ? sample(input) : undefined;
  if (
    path.endsWith('/registration/confirm') &&
    body &&
    typeof body === 'object' &&
    'newPassword' in body
  )
    body.newPassword = null;
  const errors: Fields = {};
  if (input || query) errors['400'] = 'Yêu cầu không hợp lệ';
  if (auth !== 'public' || path.endsWith('/login') || path.endsWith('/google'))
    errors['401'] = 'Thông tin xác thực không hợp lệ';
  if (auth === 'moderator') errors['403'] = 'Cần quyền kiểm duyệt';
  if (path.includes('{') && !path.includes('webhook'))
    errors['404'] = 'Không tìm thấy tài nguyên';
  if (input && auth !== 'sepay' && auth !== 'xepay')
    errors['422'] = 'Dữ liệu không hợp lệ hoặc vi phạm quy tắc nghiệp vụ';
  if (path.endsWith('/profile/avatar')) {
    if (method === 'GET') errors['404'] = 'Không có ảnh đại diện';
    if (method === 'PUT') {
      errors['413'] = 'Tệp quá lớn';
      errors['415'] = 'Định dạng ảnh không được hỗ trợ';
    }
  }
  if (group === 'Health' && path.endsWith('/ready'))
    errors['503'] = 'Cơ sở dữ liệu chưa sẵn sàng';
  if (group === 'Pumi' && method === 'POST' && input) {
    errors['429'] = 'Vượt hạn mức';
    errors['502'] = 'Lỗi dịch vụ AI';
  }
  if (group === 'SePay' && auth === 'session' && !path.endsWith('/status'))
    errors['502'] = 'Không nhận được phản hồi từ SePay';
  const extraHeaders: Fields = {};
  if (path.endsWith('/session-cookie'))
    extraHeaders['X-Pumo-Session'] = 'migrate';
  if (path.includes('/registration/'))
    extraHeaders['X-Pumo-Device'] = '<DEVICE_ID>';
  if (auth === 'xepay') extraHeaders['X-XePay-Signature'] = '<SIGNATURE>';
  return {
    method,
    path,
    title,
    group,
    auth,
    extraHeaders,
    description:
      group === 'XePay'
        ? description +
          ' Chỉ bật trong môi trường Development có cấu hình XePay.'
        : description,
    status: status ?? 200,
    query,
    request,
    body,
    response,
    result: output && output !== 'binary' ? sample(output) : undefined,
    multipart: input === 'AvatarForm',
    imageResponse: output === 'binary',
    scalar: output === 'int32' ? 'int32' : undefined,
    errors,
    lock: group === 'Ledger' && method !== 'GET' ? '#0 Owner' : undefined,
    rule: request?.requestId
      ? 'Giữ nguyên requestId và nội dung khi gửi lại.'
      : undefined,
  };
}
export const additionalCore = (snapshot.operations as Operation[]).map(
  describe,
);
