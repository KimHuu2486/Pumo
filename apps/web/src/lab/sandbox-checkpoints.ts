/** Purpose: Share the same module labels between live execution and playback. */
import type { Step, Unit } from './ArchitectureMap';
import type { Endpoint } from './api-catalog';
import type { SandboxStage } from './sandbox-api';
const units: Record<string, Unit> = {
  Identity: 'identity',
  Planning: 'planning',
  Notifications: 'notices',
  Recurring: 'recurring',
  Ledger: 'ledger',
  Pumi: 'pumi',
};
/** Map runtime checkpoints to the visible logical components. @param e Active operation. @returns Stage labels. */
export function checkpoints(e: Endpoint): Record<SandboxStage, Step> {
  const module = units[e.group] ?? 'web';
  const write = e.group === 'Pumi' ? 'ledger' : module;
  return {
    access: ['web', 'Kiểm tra quyền chạy trong Lab'],
    session: ['identity', 'Xác thực phiên sandbox'],
    path: ['web', 'Kiểm tra ID trong đường dẫn'],
    json: ['web', e.query ? 'Đọc JSON truy vấn' : 'Đọc JSON yêu cầu'],
    operation: [
      module,
      e.method === 'GET' ? e.title : 'Kiểm tra dữ liệu · ' + e.title,
    ],
    dispatch: [
      write,
      e.request?.requestId
        ? 'Đối chiếu requestId và xử lý lệnh'
        : 'Xử lý lệnh trên sổ',
    ],
    recognize: ['pumi', 'Nhận diện văn bản cục bộ'],
    draft: [
      'pumi',
      e.path.endsWith('/cancel') ? 'Hủy bản nháp' : 'Lưu bản nháp trong phiên',
    ],
    receipt: ['db', 'Đọc kết quả từ sổ Lab'],
  };
}
