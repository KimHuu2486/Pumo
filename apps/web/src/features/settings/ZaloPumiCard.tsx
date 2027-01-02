/** Purpose: Manage Zalo Pumi Bot pairing codes and link status inside Settings in API and sandbox modes. */
import type { JSX } from 'react';
import {
  createPumiZaloBotLinkCode,
  fetchPumiZaloBotStatus,
  unlinkPumiZaloBot,
  updatePumiZaloBotAlerts,
} from '../../app/adapters/http/pumi-api';
import { apiMode } from '../../app/data/api-client';
import { BotChannelCard } from './BotChannelCard';

/** Renders the Zalo Pumi Bot pairing card inside Settings.
 * @param props Identifier of the current signed-in account.
 * @returns Settings card, or null when the API reports the bot is disabled.
 */
export function ZaloPumiCard({
  accountId,
}: {
  accountId: string;
}): JSX.Element {
  return (
    <BotChannelCard
      accountId={accountId}
      storageKeyPrefix="pumo.sandbox.zalo-bot.v1."
      headingId="zalo-pumi-heading"
      heading="Trợ lý Pumi trên Zalo"
      channelName="Zalo"
      sandboxBotUsername="@PumiBot"
      sandboxCommand="/ketnoi PUMO7K2M"
      defaultAlertsEnabled={false}
      linkedNote={
        <>
          Gửi <code>/sodu</code> để xem số dư ví hoặc <code>/ngansach</code> để
          xem ngân sách kỳ này. Hai lệnh này không tính vào lượt hỏi Pumi.
        </>
      }
      unlinkedDescription={
        /** Builds the Zalo unlinked description copy. @param username Bot username. @returns Card description. */ (
          username,
        ) =>
          `Ghi chi tiêu nhanh và hỏi Pumi trực tiếp trên Zalo${username ? ` (${username})` : ''}.`
      }
      alertsLabel="Nhận cảnh báo tự động qua Zalo"
      alertsHint={
        apiMode
          ? 'Pumi sẽ gửi thông báo vào cuộc trò chuyện này, kể cả thông tin về số tiền, ngân sách và lịch thanh toán.'
          : 'Chế độ xem thử chỉ lưu tùy chọn trên thiết bị này.'
      }
      alertsBusyCursor="wait"
      pairingLead="Gửi tin nhắn sau vào bot Zalo:"
      pairingGap="0.5rem"
      clearAlertsOnUnlink
      strictSandboxAlertStorage
      errors={{
        generate: 'Không thể tạo mã kết nối. Vui lòng thử lại.',
        unlink: 'Không thể ngắt kết nối Zalo. Vui lòng thử lại.',
        alerts: 'Chưa lưu được tùy chọn cảnh báo Zalo. Vui lòng thử lại.',
      }}
      fetchStatus={fetchPumiZaloBotStatus}
      createLinkCode={createPumiZaloBotLinkCode}
      unlink={unlinkPumiZaloBot}
      updateAlerts={updatePumiZaloBotAlerts}
    />
  );
}
