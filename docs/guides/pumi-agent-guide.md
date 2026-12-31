# Hướng dẫn kiến trúc và vận hành Pumi Agent

Tài liệu này mô tả đầy đủ kiến trúc, tập công cụ, cơ chế kiểm duyệt chống bịa số, bộ nhớ hội thoại, ngân sách thời gian và cờ cấu hình của **Pumi Agent** trên nhánh `main`.

## Tổng quan kiến trúc

![Bên trong 1 lượt Pumi: Fast Path và Zero-Trust Agentic Loop](../assets/pumo-agentic-loop.png)

Pumi Agent hoạt động theo mô hình **backend giữ quyền kiểm soát tuyệt đối** (server-owned tools & facts): mô hình Gemini qua dịch vụ Python FastAPI/LangGraph (`apps/pumi-agent`) chỉ đề xuất lời gọi công cụ đọc và diễn đạt câu trả lời; toàn bộ xác thực, hạn mức 15 lượt/ngày, truy vấn dữ liệu, tính toán tài chính và kiểm duyệt con số đều do backend `.NET 10` thực hiện.

```mermaid
flowchart LR
    Web["Web / PWA (PumiConversation / PumiChatPanel)"] -->|"POST /api/v1/pumi/assistant/query"| API["PumiAssistantService (.NET 10)"]
    API --> Loop["PumiAgentLoop (TurnLimit 8.5s)"]
    Loop -->|"POST /internal/v1/agent/step"| Agent["apps/pumi-agent (FastAPI + LangGraph)"]
    Agent -->|"generateContent"| Gemini["Google Gemini API"]
    Loop --> Toolbox["PumiToolbox (16 tool definitions)"]
    Toolbox --> Ledger["ILedgerQueryFacade"]
    Toolbox --> Planning["IPlanningQueryFacade"]
    Toolbox --> Recurring["IRecurringQueryFacade"]
    Toolbox --> Sheet["PumiFactSheet ({{id}} verification)"]
    Sheet --> API
```

Khi `Pumi__Agent__Loop` tắt hoặc vòng lặp hết thời gian chờ, hệ thống chuyển sang luồng phân loại ý định dự phòng (`PumiIntentClassifier` + `SanitizeClarifyReason`) mà không làm mất an toàn số liệu.

## Danh sách 16 công cụ allowlist (`PumiToolbox`)

`Definitions` trong [PumiToolbox.cs](../../apps/modules/Pumi/Pumi.Application/PumiToolbox.cs) khai báo 16 công cụ. `Available` loại bỏ `plan_spending`, `get_streak` và `get_forecast` khi tắt tính năng tương ứng, cùng `get_upcoming_recurring` nếu thiếu dịch vụ Recurring.

Không công cụ nào nhận `user_id`/`owner_id` từ mô hình; danh tính chủ sở hữu luôn lấy từ `PumiToolScope` của phiên đã xác thực.

| Tên công cụ                   | Tham số chính                                                                                      | Nguồn dữ liệu                                                                               | Điều kiện bật                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------- |
| `get_balances`                | `source_wallet?`                                                                                   | `ILedgerQueryFacade`                                                                        | Luôn bật                           |
| `get_cashflow`                | `from`, `to`, `source_wallet?`, `purpose?`                                                         | `ILedgerQueryFacade`                                                                        | Luôn bật                           |
| `compare_periods`             | `first_from`, `first_to`, `second_from`, `second_to`, `source_wallet?`, `purpose?`                 | `ILedgerQueryFacade`                                                                        | Luôn bật                           |
| `get_budget_status`           | `purpose?`                                                                                         | `IPlanningQueryFacade`                                                                      | Luôn bật                           |
| `get_forecast`                | `purpose?`                                                                                         | `PumiForecastReader`                                                                        | `Pumi__Forecast=true`              |
| `suggest_budget`              | `purpose` (bắt buộc)                                                                               | `IPlanningQueryFacade`                                                                      | Luôn bật                           |
| `get_goals`                   | `goal?`                                                                                            | `IPlanningQueryFacade`                                                                      | Luôn bật                           |
| `query_transactions`          | `metric`, `group_by`, `from`, `to`, `direction?`, `order?`, `source_wallet?`, `purpose?`           | `ILedgerQueryFacade` (tổng hợp ngày)                                                        | Luôn bật                           |
| `search_transactions`         | `from`, `to`, `keyword?`, `direction?`, `min_amount?`, `max_amount?`, `unclassified_only?`, ví/mục | `ILedgerQueryFacade.SearchEntriesAsync`                                                     | Luôn bật                           |
| `get_upcoming_recurring`      | `days?` (`1..90`, mặc định `30`)                                                                   | `IRecurringQueryFacade`                                                                     | Khi inject `IRecurringQueryFacade` |
| `check_affordability`         | `amount` (bắt buộc), `source_wallet?`, `purpose?`                                                  | `Ledger` + `Planning` + `Recurring`                                                         | Luôn bật                           |
| `get_spending_anomalies`      | `purpose?`                                                                                         | `ILedgerQueryFacade` (so 3 tháng trước)                                                     | Luôn bật                           |
| `plan_spending`               | `period`, `total?`, `amounts?`, `amount_unit?`, `based_on?`                                        | `PumiBudgetPlanner`                                                                         | `Pumi__Planning=true`              |
| `get_streak`                  | _(không có)_                                                                                       | `PumiStreakService`                                                                         | `Pumi__Streak=true`                |
| `open_pending_classification` | `keyword?`                                                                                         | `OpenPendingClassificationAsync` mở hàng chờ theo từ khóa để người dùng tự kiểm tra và lưu. | Luôn bật                           |
| `create_transaction_draft`    | _(không có — bàn giao sang luồng nháp)_                                                            | `PumiTransactionDraftHandler`                                                               | Luôn bật                           |

## Cơ chế chống bịa số và an toàn đầu vào

![Zero-Trust AI: đầu ra LLM là dữ liệu chưa tin cậy, không phải lệnh ghi sổ](../assets/pumo-zero-trust-sequence.png)

1. **Trích dẫn bắt buộc (`PumiFactSheet`):** Mọi số tiền, ngày, phần trăm hoặc số ngày trong câu trả lời của mô hình phải là mã `{{id}}` lấy từ kết quả công cụ. Backend kiểm tra chéo ngữ nghĩa tăng/giảm, đã chi/còn lại, kỳ trước/kỳ sau và tên ví gần nhất trước khi thay mã bằng giá trị thật.
2. **Chống prompt injection từ dữ liệu người dùng:** Hàm `CleanSnippet` loại bỏ ký tự điều khiển, xuống dòng và các dấu cú pháp (`{}`, `[]`, `<>`, `` ` ``, `*`, `#`) khỏi ghi chú giao dịch và tên lịch định kỳ trước khi đưa vào ngữ cảnh mô hình.
3. **Làm sạch lý do hỏi lại (`SanitizeClarifyReason`):** Ở nhánh dự phòng `clarify`, chuỗi thuần ASCII/tiếng Anh (ví dụ meta-description nội bộ) được thay bằng câu hướng dẫn tiếng Việt mặc định và không đính kèm danh sách ví/mục đích vô nghĩa khi người dùng chỉ chào hỏi hoặc hỏi năng lực.
4. **Định dạng phản hồi:** Mô hình trả văn bản thuần (không link, không markdown `*`, `#`, `` ` ``) và được phép xuống dòng bằng gạch đầu dòng `- `; frontend dùng `white-space: pre-line` trên `.pumi-bubble > p`.

## Bộ nhớ hội thoại và tối ưu `IsSmallTalk`

- `PumiConversationContext` giữ tối đa 6 lượt gần nhất trong 7 ngày cùng `ConversationId`, đồng thời thay toàn bộ con số của các lượt cũ bằng `[số cũ]` để buộc mô hình lấy số liệu mới khi cần trả lời câu tiếp nối.
- Với các câu chào hỏi/hỏi năng lực thuần túy (`IsSmallTalk` trong `PumiAgentLoop`), backend **bỏ qua** bước pre-fetch `get_budget_status` và `get_forecast` để giảm độ trễ và tránh nhét số liệu không liên quan vào câu trả lời.
- Nút **Bắt đầu hội thoại mới** gọi API gỡ liên kết `ConversationId` của các lượt trước mà vẫn giữ nguyên hạn mức 15 lượt/ngày và replay idempotent.

## Ngân sách thời gian và cờ cấu hình

| Biến cấu hình                                              | Mặc định | Phạm vi áp dụng                                                    |
| ---------------------------------------------------------- | -------- | ------------------------------------------------------------------ |
| `Pumi__Agent__BudgetMs`                                    | `4500`   | Ngân sách chung cho `/internal/v1/interpret`, `recognize/text`     |
| `Pumi__Agent__StepBudgetMs` / `PUMI_STEP_TIMEOUT_MS`       | `9000`   | Ngân sách riêng cho `/internal/v1/agent/step` (`TurnLimit = 8500`) |
| `Pumi__Agent__ReceiptBudgetMs` / `PUMI_RECEIPT_TIMEOUT_MS` | `10000`  | Ngân sách riêng cho `/internal/v1/recognize/receipt`               |
| `Pumi__Agent__Loop`                                        | `false`  | Bật vòng lặp Agentic nhiều bước (`PumiAgentLoop`)                  |
| `Pumi__Agent__Narrate`                                     | `false`  | Diễn đạt thân thiện các câu trả lời mẫu (bị giới hạn chặt)         |
| `Pumi__Forecast`                                           | `false`  | Bật `get_forecast` và dải cảnh báo `PumiInsightStrip`              |
| `Pumi__ForecastNotices`                                    | `false`  | Bật `PumiForecastWorker` gửi thông báo dự báo hàng ngày            |
| `Pumi__Visuals`                                            | `false`  | Đính kèm biểu đồ đi kèm câu trả lời (`PumiVisuals`)                |
| `Pumi__Planning`                                           | `false`  | Bật `plan_spending` đề xuất bảng ngân sách để người dùng tự lưu    |
| `Pumi__Streak`                                             | `false`  | Bật `get_streak` theo dõi chuỗi ngày ghi chép                      |

## Triển khai Staging và Production

Cả **Staging** (Render `pumo-api-staging`, `https://api-staging.pumo.uk`) lẫn **Production** (Azure Container Apps Consumption `pumo-api-my-std`, `https://api.pumo.uk`, từ `v1.4.0`) đều dùng mục tiêu Docker `target: pumi-staging` (`pumi.combined`) chạy `.NET 10` và loopback Python Agent trong cùng một container (`0.5Gi` RAM), với đầy đủ 7 cờ Pumi bật (`Loop`, `Narrate`, `Forecast`, `ForecastNotices`, `Planning`, `Streak`, `Visuals`).

Nếu cần quay về adapter `.NET` trực tiếp mà không đổi image, đặt `PUMI_COLOCATED=false` trên dịch vụ rồi khởi động lại.

### Dữ liệu và khôi phục

1. Trước khi nâng cấp schema hoặc chạy image mới, sao lưu PostgreSQL; khi bật `Database__MigrateOnStartup`, API tự áp dụng migration ngay cả khi tắt các cờ Pumi.
2. Trong schema `pumi`, bảng `interactions` có `ConversationId` để nối ngữ cảnh hội thoại và bảng `preferences` lưu tùy chọn cách trả lời. Khi cần quay lại image cũ, ưu tiên giữ nguyên các cột/bảng bổ sung để không mất dữ liệu.

## Kênh chat trực tiếp (Telegram & Zalo Bot)

![Định tuyến Bot Telegram và Zalo: lệnh xác định bỏ qua AI](../assets/pumo-bot-routing.png)

Ngoài giao diện Web PWA, Pumi còn nhận tin nhắn trực tiếp từ **Telegram Bot** (`PumiTelegramBotService`) và **Zalo Bot Platform** (`PumiZaloBotService`):

- **Lệnh nhanh 0 quota AI (`BotQuickCommands`):** `/sodu` và `/ngansach` truy vấn trực tiếp `ILedgerQueryFacade` / `IPlanningQueryFacade` (~15 ms), không gọi LLM và không tính vào 15 lượt/ngày.
- **Cảnh báo chủ động (`BotNotificationDispatchers`):** Cả hai kênh đăng ký `INotificationBotDispatcher` (Telegram mặc định bật, Zalo mặc định tắt `AlertsEnabled=false` cho tới khi người dùng bật trong Cài đặt).
- **Chi tiêu nhóm Telegram (`TelegramGroupExpenseService`):** Chỉ xử lý lệnh `/chia`, `/split`, `/congno`, `/no`, `/nhom`, `/help`, callback `grp:` hoặc mention trực tiếp `@bot`; bỏ qua chat thường. Chỉ người trả trước mới có quyền xác nhận đã trả hoặc hủy khoản chi.
- **Độ tin cậy webhook (`BotDelivery`):** Dùng lease 3 phút trên PostgreSQL để lưu `PendingReply`, chỉ trả `503` với lỗi tạm thời (`408`/`429`/`5xx`/mạng) và trả `200` (bỏ qua) với lỗi `4xx` vĩnh viễn như user chặn bot (`403`).

## Tài liệu liên quan

- [Hợp đồng OpenAPI v1](../../apps/pumi-agent/contracts/v1/openapi.json)
- [Hướng dẫn kiểm thử (bao gồm Pumi U501–U506)](testing-guide.md)
- [Khởi chạy và kiểm thử `apps/pumi-agent`](../../apps/pumi-agent/README.md)
- [Tham chiếu các module toàn hệ thống](modules-reference.md)
