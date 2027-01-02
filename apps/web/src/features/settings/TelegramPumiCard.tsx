/** Purpose: Manage Telegram Pumi Bot pairing codes, deep links and link status inside Settings in API and sandbox modes. */
import type { JSX } from 'react';
import {
  createPumiTelegramBotLinkCode,
  fetchPumiTelegramBotStatus,
  unlinkPumiTelegramBot,
  updatePumiTelegramBotAlerts,
} from '../../app/adapters/http/pumi-api';
import { BotChannelCard } from './BotChannelCard';

/** Strips leading @ symbols from a Telegram bot username.
 * @param raw Raw bot username string.
 * @returns Normalized username without leading @.
 */
function normalizeTelegramUsername(raw: string | null | undefined): string {
  return raw?.trim().replace(/^@+/, '') ?? '';
}

/** Renders the Telegram Pumi Bot pairing card inside Settings.
 * @param props Identifier of the current signed-in account.
 * @returns Settings card, or null when the API reports the bot is disabled.
 */
export function TelegramPumiCard({
  accountId,
}: {
  accountId: string;
}): JSX.Element {
  return (
    <BotChannelCard
      accountId={accountId}
      storageKeyPrefix="pumo.sandbox.telegram-bot.v1."
      headingId="telegram-pumi-heading"
      heading="Trợ lý Pumi trên Telegram"
      channelName="Telegram"
      sandboxBotUsername="PumiBot"
      sandboxCommand="/start PUMO7K2M"
      sandboxDeepLink="https://t.me/PumiBot?start=PUMO7K2M"
      defaultAlertsEnabled
      normalizeDisplayUsername={normalizeTelegramUsername}
      linkedNote="Nhắn chi tiêu hoặc bấm nút Lưu/Hủy ngay dưới tin nhắn của Pumi."
      unlinkedDescription={
        /** Builds the Telegram unlinked description copy. @param username Normalized bot username. @returns Card description. */ (
          username,
        ) =>
          `Ghi chi tiêu nhanh có nút bấm Lưu/Hủy trực tiếp trên Telegram${username ? ` (@${username})` : ''}.`
      }
      alertsLabel="Nhận cảnh báo tự động qua Telegram"
      alertsHint="Cảnh báo ngân sách, lịch định kỳ và giao dịch chờ phân loại."
      alertsBusyCursor="not-allowed"
      pairingLead="Hoặc gửi lệnh sau vào bot:"
      deepLinkLabel="Mở Telegram để kết nối"
      pairingGap="0.6rem"
      clearAlertsOnUnlink={false}
      errors={{
        generate: 'Không thể tạo mã kết nối. Vui lòng thử lại.',
        unlink: 'Không thể ngắt kết nối Telegram. Vui lòng thử lại.',
        alerts: 'Không thể cập nhật cài đặt cảnh báo. Vui lòng thử lại.',
      }}
      fetchStatus={fetchPumiTelegramBotStatus}
      createLinkCode={createPumiTelegramBotLinkCode}
      unlink={unlinkPumiTelegramBot}
      updateAlerts={updatePumiTelegramBotAlerts}
    />
  );
}
