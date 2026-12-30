/** Purpose: Map Pumo commands and Pumi events to verified .NET 10 HTTP contracts and PostgreSQL advisory lock namespaces. */
import type { AccountCommand } from '../app/domain/phase2-accounts';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { RecurringCommand } from '../app/domain/phase2-recurring';

export type LabContext =
  'Ledger' | 'Planning' | 'Recurring' | 'Notifications' | 'Pumi' | 'Identity';

export type LabScenarioId =
  'idempotency' | 'pumi-zero-trust' | 'dual-wallet' | 'locks';

export interface AdvisoryLockSpec {
  id: number;
  name: string;
  group: 'transaction' | 'identity' | 'bank' | 'system';
  scope: string;
  description: string;
}

export interface LabBlueprint {
  context: LabContext;
  actionLabel: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'LOCAL';
  route: string;
  locks: string[];
  idempotencyRule: string;
  dbWrites: '0' | 'atomic';
  invariantNote: string;
  docsUrl: string;
}

/** Exact mirror of apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs. */
export const ADVISORY_LOCKS: readonly AdvisoryLockSpec[] = [
  {
    id: 0,
    name: 'Owner',
    group: 'transaction',
    scope: 'Theo UserId',
    description:
      'Khóa trạng thái tài chính dùng chung cho Ledger, Planning, Recurring, Notifications và Pumi.',
  },
  {
    id: 11,
    name: 'Email',
    group: 'identity',
    scope: 'Theo Email',
    description:
      'Tuần tự hóa đăng ký, đăng nhập, OTP, đổi mật khẩu và thao tác kiểm duyệt.',
  },
  {
    id: 12,
    name: 'IdentityLookup',
    group: 'identity',
    scope: 'Theo Subject',
    description:
      'Tuần tự hóa ánh xạ tài khoản OAuth/OIDC (như Google subject).',
  },
  {
    id: 13,
    name: 'ProviderAccount',
    group: 'bank',
    scope: 'Theo nhà cung cấp',
    description:
      'Ngăn hai người dùng liên kết trùng cùng một tài khoản ngân hàng ngoài.',
  },
  {
    id: 14,
    name: 'BankConnection',
    group: 'bank',
    scope: 'Theo UserId',
    description: 'Tuần tự hóa làm mới OAuth token và đăng ký webhook SePay.',
  },
  {
    id: 23,
    name: 'Notification',
    group: 'transaction',
    scope: 'Theo UserId',
    description:
      'Chống phát sinh thông báo trùng và tuần tự hóa tùy chọn email.',
  },
  {
    id: 24,
    name: 'ModAlert',
    group: 'identity',
    scope: 'Theo UserId + loại',
    description: 'Gộp cảnh báo bảo mật trùng cho Mod Portal.',
  },
  {
    id: 91,
    name: 'WorkerLeader',
    group: 'system',
    scope: 'Session-level',
    description:
      'Đảm bảo chỉ một replica chạy mỗi lượt quét nền (không chạy trong request giao dịch).',
  },
  {
    id: 97,
    name: 'StartupMigration',
    group: 'system',
    scope: 'Session-level',
    description:
      'Tuần tự hóa EF Core DDL migration khi rolling deploy (chỉ chạy lúc khởi động API).',
  },
];

const DOCS_BASE = 'https://docs.pumo.uk';

/** Parse an allowlisted scenario query string without accepting arbitrary payloads.
 * @param search Window location search string.
 * @returns Validated scenario identifier or null.
 */
export function parseLabScenarioParam(search: string): LabScenarioId | null {
  const value = new URLSearchParams(search).get('scenario');
  switch (value) {
    case 'idempotency':
    case 'pumi-zero-trust':
    case 'dual-wallet':
    case 'locks':
      return value;
    default:
      return null;
  }
}

/** Map a FinanceCommand to its verified .NET 10 HTTP contract and lock blueprint.
 * @param command Executed finance command.
 * @returns Static architecture blueprint matched to source.
 */
export function resolveFinanceBlueprint(command: FinanceCommand): LabBlueprint {
  const isPumiOrigin = 'origin' in command && command.origin === 'pumi';
  if (isPumiOrigin) {
    return {
      context: 'Pumi',
      actionLabel: 'Xác nhận nháp Pumi (ghi sổ)',
      method: 'PUT',
      route: '/api/v1/pumi/drafts/{draftId}/confirmation',
      locks: ['Owner'],
      idempotencyRule: '(UserId, RequestId) · trạng thái bản nháp',
      dbWrites: 'atomic',
      invariantNote:
        'Chỉ bước xác nhận của người dùng mới ghi vào sổ cái nguyên tử dưới khóa Owner · 0.',
      docsUrl: `${DOCS_BASE}/pumi/zero-trust/`,
    };
  }

  switch (command.type) {
    case 'recordExpense':
    case 'recordIncome':
      return {
        context: 'Ledger',
        actionLabel:
          command.type === 'recordExpense' ? 'Ghi chi tiêu' : 'Ghi thu nhập',
        method: 'POST',
        route: '/api/v1/ledger/transactions',
        locks: ['Owner'],
        idempotencyRule: '(UserId, RequestId)',
        dbWrites: 'atomic',
        invariantNote:
          'Gửi lại cùng operationId bị chặn ở tầng domain (phase2-finance.ts) và unique index ở PostgreSQL.',
        docsUrl: `${DOCS_BASE}/correctness/idempotency/`,
      };
    case 'transferSources':
      return {
        context: 'Ledger',
        actionLabel: 'Chuyển giữa ví nguồn',
        method: 'POST',
        route: '/api/v1/ledger/internal-transfers/manual',
        locks: ['Owner'],
        idempotencyRule: '(UserId, RequestId)',
        dbWrites: 'atomic',
        invariantNote:
          'Cặp chuyển nội bộ không tính là thu hoặc chi, giữ nguyên tổng tài sản.',
        docsUrl: `${DOCS_BASE}/domain/ledger/`,
      };
    case 'deleteTransferSources':
      return {
        context: 'Ledger',
        actionLabel: 'Xóa chuyển nội bộ',
        method: 'DELETE',
        route: `/api/v1/ledger/internal-transfers/${command.transferId}`,
        locks: ['Owner'],
        idempotencyRule: '(UserId, RequestId)',
        dbWrites: 'atomic',
        invariantNote: 'Xóa đồng bộ cả hai vế của giao dịch chuyển nội bộ.',
        docsUrl: `${DOCS_BASE}/domain/ledger/`,
      };
    case 'updateTransaction':
      return {
        context: 'Ledger',
        actionLabel: 'Cập nhật giao dịch',
        method: 'PUT',
        route: `/api/v1/ledger/transactions/${command.transactionId}`,
        locks: ['Owner'],
        idempotencyRule: 'Optimistic revision + Owner lock',
        dbWrites: 'atomic',
        invariantNote:
          'Cập nhật số dư ví nguồn và ngân sách ví mục đích trong cùng transaction.',
        docsUrl: `${DOCS_BASE}/domain/ledger/`,
      };
    case 'deleteTransaction':
      return {
        context: 'Ledger',
        actionLabel: 'Xóa giao dịch',
        method: 'DELETE',
        route: `/api/v1/ledger/transactions/${command.transactionId}`,
        locks: ['Owner'],
        idempotencyRule: 'Owner lock',
        dbWrites: 'atomic',
        invariantNote:
          'Hoàn nguyên số dư ví nguồn và hạn mức đã dùng nguyên tử.',
        docsUrl: `${DOCS_BASE}/domain/ledger/`,
      };
    case 'allocateBudget':
    case 'reclaimAllocation':
    case 'transferAllocation':
    case 'rebalanceBudget':
      return {
        context: 'Planning',
        actionLabel: 'Phân bổ ngân sách',
        method: 'POST',
        route: '/api/v1/planning/periods/{periodId}/allocations',
        locks: ['Owner'],
        idempotencyRule: '(UserId, RequestId)',
        dbWrites: 'atomic',
        invariantNote:
          'Hai loại ví độc lập: dịch chuyển Ví mục đích giữ nguyên 100% Tổng tài sản (Ví nguồn).',
        docsUrl: `${DOCS_BASE}/architecture/dual-wallet/`,
      };
    case 'fundGoal':
    case 'withdrawGoal':
    case 'createGoal':
    case 'updateGoal':
    case 'completeGoal':
    case 'cancelGoal':
    case 'deleteGoal':
      return {
        context: 'Planning',
        actionLabel: 'Thao tác mục tiêu tiết kiệm',
        method:
          command.type === 'deleteGoal'
            ? 'DELETE'
            : command.type === 'updateGoal'
              ? 'PUT'
              : 'POST',
        route:
          command.type === 'fundGoal' || command.type === 'withdrawGoal'
            ? `/api/v1/planning/goals/${command.goalId}/savings`
            : command.type === 'completeGoal' || command.type === 'cancelGoal'
              ? `/api/v1/planning/goals/${command.goalId}/close`
              : '/api/v1/planning/goals',
        locks: ['Owner'],
        idempotencyRule: '(UserId, RequestId)',
        dbWrites: 'atomic',
        invariantNote:
          'Quỹ mục tiêu nằm trong tổng tiền đã phân bổ, không cộng đôi tài sản.',
        docsUrl: `${DOCS_BASE}/domain/planning/`,
      };
    case 'receiveSyncBatch':
      return {
        context: 'Ledger',
        actionLabel: 'Đồng bộ giao dịch ngân hàng',
        method: 'POST',
        route: '/api/v1/sepay/links/{walletId}/sync',
        locks: ['Owner', 'ProviderAccount'],
        idempotencyRule: '(SourceWalletId, ProviderEventId)',
        dbWrites: 'atomic',
        invariantNote:
          'Chống ghi trùng webhook SePay bằng khóa duy nhất theo ví nguồn và mã sự kiện.',
        docsUrl: `${DOCS_BASE}/correctness/sepay-webhook/`,
      };
    default:
      return {
        context: 'Ledger',
        actionLabel: `Lệnh tài chính (${command.type})`,
        method: 'POST',
        route: '/api/v1/ledger/source-wallets',
        locks: ['Owner'],
        idempotencyRule: '(UserId, RequestId)',
        dbWrites: 'atomic',
        invariantNote:
          'Mọi mutation tài chính đi qua khóa Owner · 0 để bảo toàn bất biến số dư.',
        docsUrl: `${DOCS_BASE}/correctness/advisory-locks/`,
      };
  }
}

/** Map a RecurringCommand to its verified HTTP contract and lock blueprint.
 * @param command Executed recurring or notification command.
 * @returns Static architecture blueprint matched to source.
 */
export function resolveRecurringBlueprint(
  command: RecurringCommand,
): LabBlueprint {
  if (
    command.type === 'markNotificationRead' ||
    command.type === 'markAllNotificationsRead'
  ) {
    return {
      context: 'Notifications',
      actionLabel: 'Đánh dấu đã đọc thông báo',
      method: 'PUT',
      route: '/api/v1/notifications/read',
      locks: ['Notification'],
      idempotencyRule: 'Idempotent update theo NotificationId',
      dbWrites: 'atomic',
      invariantNote:
        'Khóa riêng Notification · 23 tránh tranh chấp với ghi sổ cái.',
      docsUrl: `${DOCS_BASE}/correctness/advisory-locks/`,
    };
  }
  return {
    context: 'Recurring',
    actionLabel: `Lịch định kỳ (${command.type})`,
    method: 'POST',
    route: '/api/v1/recurring/schedules',
    locks: ['Owner'],
    idempotencyRule: '(UserId, RequestId)',
    dbWrites: 'atomic',
    invariantNote:
      'Sinh kỳ đến hạn và đối soát khoản chi liên kết dưới khóa Owner · 0.',
    docsUrl: `${DOCS_BASE}/domain/recurring/`,
  };
}

/** Map an AccountCommand to its verified HTTP contract and lock blueprint.
 * @param command Executed account command.
 * @returns Static architecture blueprint matched to source.
 */
export function resolveAccountBlueprint(command: AccountCommand): LabBlueprint {
  if (command.type === 'account.login') {
    return {
      context: 'Identity',
      actionLabel: 'Khởi tạo phiên cục bộ',
      method: 'POST',
      route: '/api/v1/identity/login',
      locks: ['Email'],
      idempotencyRule: 'Session token + Lockout theo Email',
      dbWrites: 'atomic',
      invariantNote:
        'Trên backend thật, luồng đăng nhập giữ khóa Email · 11 để tuần tự hóa kiểm tra bảo mật.',
      docsUrl: `${DOCS_BASE}/domain/identity/`,
    };
  }
  return {
    context: 'Identity',
    actionLabel: `Tài khoản (${command.type})`,
    method: 'PUT',
    route: '/api/v1/identity/profile',
    locks: ['Email'],
    idempotencyRule: 'Owner + Email lock',
    dbWrites: 'atomic',
    invariantNote: 'Thay đổi thông tin định danh chạy dưới khóa Email · 11.',
    docsUrl: `${DOCS_BASE}/domain/identity/`,
  };
}

/** Build the blueprint for a Pumi Zero-Trust draft step before confirmation.
 * @param kind Result kind produced by Pumi.
 * @param action Triggered sandbox helper action.
 * @returns Read-only Zero-Trust blueprint with 0 DB writes.
 */
export function resolvePumiDraftBlueprint(
  kind: string,
  action: 'draft-text' | 'draft-receipt',
): LabBlueprint {
  return {
    context: 'Pumi',
    actionLabel:
      kind === 'draft'
        ? 'Đề xuất giao dịch nháp (chưa ghi sổ)'
        : 'Truy vấn trợ lý Pumi',
    method: 'POST',
    route:
      action === 'draft-receipt'
        ? '/api/v1/pumi/drafts/receipt'
        : '/api/v1/pumi/drafts/text',
    locks: [],
    idempotencyRule:
      action === 'draft-receipt'
        ? 'SHA-256 receipt key (0 ghi sổ)'
        : 'Không ghi DB (0 DB writes)',
    dbWrites: '0',
    invariantNote:
      'Nguyên tắc Zero-Trust: 15 tools allowlist, giới hạn 8.5s. Pumi chỉ tạo bản nháp, không tự ghi vào sổ cái.',
    docsUrl: `${DOCS_BASE}/pumi/zero-trust/`,
  };
}
