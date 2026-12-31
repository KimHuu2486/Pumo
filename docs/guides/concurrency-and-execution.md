# Concurrency, Chống trùng & Đồng bộ / Bất đồng bộ

Một ví dụ xuyên suốt cho toàn bộ tài liệu này: ví nguồn của bạn đang có **100.000 ₫ chưa phân bổ**. Hai thiết bị gửi gần như cùng lúc hai yêu cầu khác nhau: thiết bị A phân bổ **80.000 ₫** (`RequestId = A1`), thiết bị B phân bổ **70.000 ₫** (`RequestId = B2`). Ngay sau đó, mạng chập chờn làm thiết bị A timeout và tự gửi lại `RequestId = A1`.

Tài liệu này giải thích cách Pumo giữ đúng số dư **20.000 ₫** mà không dùng Redis, không dùng `xmin` trên từng dòng và không chạy giao dịch phân tán 2PC.

---

## 1. Bốn lớp phòng thủ (không phải 4 bước tuần tự)

Mỗi request chỉ đi qua đúng những lớp bảo vệ tương ứng với rủi ro của nó.

| Lớp                                              | Chặn lỗi nào?                                                | Cơ chế chính trên PostgreSQL 18                                                        |
| ------------------------------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| **1. Idempotency & Chống trùng**                 | Cùng một ý định bị gửi lại (retry, webhook phát lại)         | `RequestId`, composite unique index, partial unique index, bảng `*_processed_messages` |
| **2. Serialization (TX Lock)**                   | Hai ý định khác nhau cùng sửa chung một bất biến số dư       | `pg_advisory_xact_lock` với 7 namespace (`#0`, `#11`–`#14`, `#23`–`#24`)               |
| **3. Multi-replica Coordination (Session Lock)** | Nhiều bản sao API cùng chạy sweep định kỳ hoặc migration DDL | `pg_try_advisory_lock` trên kết nối trực tiếp `PumoDirect` (`#91`, `#97`)              |
| **4. Concurrent Queue Claiming**                 | Nhiều replica tranh giành cùng một email outbox cần gửi      | `FOR UPDATE SKIP LOCKED` + lease 2 phút trong `EmailDeliveryWorker`                    |

---

## 2. Idempotency & 12 ranh giới chống trùng thực tế

Unique constraint chỉ cứu được trường hợp **cùng mã yêu cầu** (`A1 == A1`). Nó không chặn được hai yêu cầu hợp lệ khác nhau (`A1 ≠ B2`) cùng tiêu thụ số dư. Bảng dưới đây gom toàn bộ ranh giới chống trùng đang có trong mã nguồn:

| Nguồn                    | Khóa / Constraint chống trùng                                         | Phạm vi                        |
| ------------------------ | --------------------------------------------------------------------- | ------------------------------ |
| Giao dịch `Ledger`       | `(UserId, RequestId)`                                                 | `ledger.transactions`          |
| Phân bổ `Planning`       | `(UserId, RequestId)`                                                 | `planning.allocations`         |
| Biến động mục tiêu       | `(UserId, RequestId)`                                                 | `planning.goal_movements`      |
| Hội thoại `Pumi`         | `(UserId, RequestId)`                                                 | `pumi.interactions`            |
| Webhook SePay            | `UNIQUE (SourceWalletId, ProviderEventId)` + kiểm tra event cấp owner | `ledger.transactions`          |
| Telegram Bot 1-1         | `telegram_bot_processed_messages`                                     | Theo `update_id` / message     |
| Zalo Bot 1-1             | `zalo_bot_processed_messages`                                         | Theo message ID                |
| Chia bill nhóm Telegram  | `UNIQUE (TelegramChatId, MessageDedupKey)`                            | `pumi.telegram_group_expenses` |
| Thông báo trong app      | `(UserId, DeduplicationKey)`                                          | `notifications.notifications`  |
| Kỳ định kỳ (`Recurring`) | `UNIQUE (ScheduleId, DueOn)`                                          | `recurring.occurrences`        |
| Gắn giao dịch định kỳ    | `UNIQUE (TransactionId)`                                              | `recurring.occurrences`        |
| Cảnh báo Mod đang chờ    | `UNIQUE (AccountId, Kind) WHERE "Status" = 'pending'`                 | `identity.mod_alerts`          |

Hai chi tiết dễ bỏ sót:

- **Retry sau soft delete:** `LedgerService` không chỉ hỏi bản ghi đang hoạt động mà gọi `FindEntryIncludingDeletedByRequestAsync(userId, requestId)` bên trong khóa `#0 Owner`. Nếu giao dịch đã tạo trước đó rồi bị xóa mềm, lần retry muộn sẽ không âm thầm ghi lại một khoản chi thứ hai.
- **Partial unique index trên `mod_alerts`:** điều kiện `WHERE "Status" = 'pending'` cho phép lưu nhiều cảnh báo lịch sử đã đóng, nhưng tại một thời điểm chỉ tồn tại tối đa một cảnh báo đang mở cho cặp `(AccountId, Kind)`.

---

## 3. Chống Data Race & Race Condition bằng 9 Advisory Locks

![Idempotency chặn gửi trùng và Owner Lock chặn tranh chấp số dư](../assets/pumo-owner-race.png)

Với kịch bản đầu bài (`A1 = 80.000 ₫`, `B2 = 70.000 ₫` trên `100.000 ₫` chưa phân bổ):

- Không có `#0 Owner`: cả hai cùng đọc snapshot `100.000 ₫`, cùng vượt kiểm tra và cùng commit. Số dư chưa phân bổ rơi xuống **`−50.000 ₫`** (write-skew đa bảng).
- Có `#0 Owner`: A giữ khóa trước, B chờ tại `pg_advisory_xact_lock`. A commit xong (`Unallocated = 20.000 ₫`) và PostgreSQL tự nhả khóa. B nhận khóa, đọc lại giá trị mới `20.000 ₫`, bị từ chối và rollback.
- Khi A timeout và gửi lại `A1`: B đã xong từ lâu, A lấy khóa `#0`, thấy `(UserId, A1)` đã tồn tại và trả kết quả cũ mà không trừ tiền lần hai.

```sql
-- Khóa theo giao dịch (ScopedDatabaseSession.AcquireAdvisoryLockAsync)
SELECT pg_advisory_xact_lock(hashtextextended(@key, @ns));

-- Khóa theo phiên (PostgresWorkerLeaderLock)
SELECT pg_try_advisory_lock(hashtextextended($1, $2));
```

`ScopedDatabaseSession` lưu tập `_heldAdvisoryLocks` trong phạm vi một transaction để tránh gửi lặp câu lệnh SQL lấy khóa khi các module lồng nhau cùng yêu cầu một cặp `(namespaceId, key)`.

![Hai vòng đời của 9 PostgreSQL Advisory Locks và thứ tự chống deadlock](../assets/pumo-lock-scopes.png)

### Danh sách 9 namespace (`AdvisoryLockNamespaces.cs`)

| Namespace | Tên                | Vòng đời               | Bảo vệ tài nguyên                                                                                        |
| --------: | ------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------- |
|      `#0` | `Owner`            | Transaction            | Trạng thái tài chính của một người dùng xuyên `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi` |
|     `#11` | `Email`            | Transaction            | Đăng ký, đăng nhập, OTP, đổi mật khẩu và kiểm duyệt theo email                                           |
|     `#12` | `IdentityLookup`   | Transaction            | Ánh xạ subject OAuth/OIDC ngoài (Google, Zalo, Telegram)                                                 |
|     `#13` | `ProviderAccount`  | Transaction            | Liên kết tài khoản ngân hàng ngoài tránh hai người dùng gắn trùng                                        |
|     `#14` | `BankConnection`   | Transaction            | Làm mới token OAuth SePay và đăng ký webhook theo user                                                   |
|     `#23` | `Notification`     | Transaction            | Phát, gộp và cập nhật tùy chọn thông báo                                                                 |
|     `#24` | `ModAlert`         | Transaction            | Gộp cảnh báo bảo mật theo `(userId, alertKind)` cho Mod Portal                                           |
|     `#91` | `WorkerLeader`     | Session (`PumoDirect`) | Chỉ 1 replica chạy mỗi periodic sweep trong từng chu kỳ                                                  |
|     `#97` | `StartupMigration` | Session (`PumoDirect`) | Tuần tự hóa EF Core migration khi rolling deploy                                                         |

### Thứ tự chống deadlock

Quy ước thứ tự khóa đi theo nghiệp vụ chứ **không** tăng dần theo con số namespace:

- `AccountService` (liên kết Zalo / Telegram): luôn lấy **`#12 IdentityLookup` → `#0 Owner`**.
- `ModerationService`: luôn lấy **`#11 Email` → `#24 ModAlert`**.

### Tại sao chọn `#0 Owner` thay vì `xmin` / `RowVersion` hay `Serializable`?

| Phương án                                | Điểm mạnh                                                                                               | Hạn chế với Pumo                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Optimistic `xmin` / `RowVersion`**     | Nhẹ khi hai lệnh sửa cùng một dòng                                                                      | Bất biến `Unallocated = Sum(SourceWallets) − Sum(PurposeAllocations) − Sum(Goals)` trải dài nhiều bảng và nhiều schema; khóa từng dòng không chặn được phantom allocation / write-skew |
| **`Serializable` isolation**             | Database tự phát hiện xung đột tổng quát                                                                | Phải xây vòng retry khi gặp serialization failure (`40001`) trên toàn bộ đường ghi tài chính                                                                                           |
| **Transaction Advisory Lock `#0 Owner`** | Tuần tự hóa chính xác theo từng user, user khác nhau vẫn chạy song song, tự nhả khi `COMMIT`/`ROLLBACK` | Hai lệnh của cùng một user phải xếp hàng; mọi writer chạm vào bất biến đều phải tuân thủ giao thức khóa (PostgreSQL không tự ép buộc)                                                  |

### Vì sao `#91` và `#97` bắt buộc dùng `PumoDirect`?

Transaction-scoped lock chết cùng transaction, nhưng session-scoped lock bám theo **backend session của PostgreSQL**. Khi `ConnectionStrings:Pumo` đi qua transaction pooler (ví dụ cổng `6543` hoặc `pgbouncer=true`), hai transaction liên tiếp có thể rơi vào hai backend session khác nhau và để lại khóa mồ côi. `PostgresWorkerLeaderLock` tách riêng một kết nối non-pooled qua `ConnectionStrings:PumoDirect`. Nếu thiếu `PumoDirect` mà vẫn gặp pooler `6543` / `pgbouncer=true`, lớp này ghi cảnh báo và bypass session lock để tránh treo hệ thống; ngoài Development, `EnsurePumoAdvisoryLockSafety` chặn fail-fast ngay lúc khởi động.

---

## 4. Điều phối Worker & Hàng đợi đa Replica

![So sánh Leader Election và Concurrent Outbox Claiming](../assets/pumo-worker-claims.png)

Hai loại công việc nền dùng hai cơ chế hoàn toàn khác nhau:

- **Leader Election (`LeaderPeriodicWorker` · `#91`):** dùng cho 5 tác vụ quét định kỳ cần chạy độc quyền. Ở mỗi chu kỳ, các replica cùng gọi `pg_try_advisory_lock`; replica thắng lease sẽ chạy `ExecutePerOwnerAsync`, tạo một `AsyncScope` riêng cho từng user để một tài khoản lỗi không làm sập cả đợt quét.
- **Concurrent Claiming (`EmailDeliveryWorker`):** dùng cho hàng đợi email `notifications.email_deliveries`. Mọi replica đều rút song song mỗi 10 giây (tối đa 20 email/lượt) bằng câu SQL dưới đây:

```sql
ORDER BY "NextAttemptAt", "Id"
LIMIT 1
FOR UPDATE SKIP LOCKED
```

| Worker                       | Chu kỳ             | Cơ chế                       | Việc chính                                           |
| ---------------------------- | ------------------ | ---------------------------- | ---------------------------------------------------- |
| `worker:archive-expiry`      | 1 giờ              | `#91` Leader                 | Xóa hẳn ví nguồn đã lưu trữ quá 30 ngày              |
| `worker:recurring`           | 10 phút            | `#91` Leader                 | Sinh kỳ định kỳ đến hạn trước 7 ngày                 |
| `worker:budget-plan`         | 10 phút            | `#91` Leader                 | Mở kỳ ngân sách mới và cấp tự động                   |
| `worker:unclassified-digest` | 15 phút            | `#91` Leader                 | Gom thông báo giao dịch chờ phân loại từ 09:00 UTC+7 |
| `worker:pumi-forecast`       | 15 phút            | `#91` Leader                 | Đánh giá cảnh báo dự báo chi tiêu                    |
| `EmailDeliveryWorker`        | 10 giây (batch 20) | `SKIP LOCKED` + lease 2 phút | Gửi email qua Brevo HTTPS API (tối đa 8 lần thử)     |

`#97 StartupMigration` cũng dùng `PostgresWorkerLeaderLock` nhưng chỉ chạy lúc khởi động để tuần tự hóa DDL, không phải worker định kỳ.

---

## 5. Đồng bộ vs. Bất đồng bộ & Ba mức cam kết phân phối

![Ranh giới COMMIT và ba mức cam kết phân phối](../assets/pumo-sync-async.png)

Từ khóa `async/await` trong C# không quyết định kiến trúc bất đồng bộ. Thứ phân định là **vạch `POSTGRESQL COMMIT`** và câu hỏi: _caller có phải chờ việc này xong mới nhận kết quả hay không?_

| Mức cam kết           | Thành phần                                                                                                        | Ý nghĩa khi xảy ra lỗi                                                                                                                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Atomic**            | Ghi sổ, phân bổ, chuyển nội bộ, `*.Contracts`, `InProcessIntegrationEventBus`, ghi dòng outbox `email_deliveries` | Cùng `COMMIT` hoặc cùng `ROLLBACK`; không có trạng thái ghi dở dang                                                                                                                              |
| **Durable**           | `EmailDeliveryWorker` → Brevo HTTPS API                                                                           | Sống sót qua restart và retry đa replica; lưu ý `SKIP LOCKED` chống tranh chấp claim, không tự biến gửi mail ngoài mạng thành _exactly-once_ nếu tiến trình chết ngay sau khi Brevo nhận request |
| **Best-effort**       | `BotDelivery` (Telegram / Zalo proactive alerts)                                                                  | Chạy sau `COMMIT`, tổng deadline lô 8 giây, CTS riêng 5 giây để lưu trạng thái reply; bot lỗi không bao giờ rollback sổ cái                                                                      |
| **Human-in-the-loop** | `Pumi` AI Agentic Loop (`8,5s` hard cap)                                                                          | Không giữ transaction DB trong lúc chờ người dùng bấm xác nhận; mỗi lần xác nhận là một HTTP request và một transaction mới                                                                      |

Các lệnh nhanh qua Telegram/Zalo (`/sodu`, `/ngansach`, `/chia`, `/congno`) đi đường tắt xác định ngay trong `.NET 10`: đồng bộ, `< 150 ms`, tốn **0 lượt AI**.

---

## 6. Bản đồ mã nguồn đối chiếu

- [`AdvisoryLockNamespaces.cs`](../../apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs) — 9 hằng số namespace.
- [`ScopedDatabaseSession.cs`](../../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/ScopedDatabaseSession.cs) — chia sẻ `NpgsqlConnection`, enlist 6 `DbContext`, cache `_heldAdvisoryLocks`.
- [`PostgresUnitOfWork.cs`](../../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/PostgresUnitOfWork.cs) — transaction lồng nhau, kiểm tra `IsStricterIsolation`, gọi event bus trước `COMMIT`.
- [`InProcessIntegrationEventBus.cs`](../../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/InProcessIntegrationEventBus.cs) — hàng đợi `_pending` / `_deferred`, `HashSet` coalescing và giới hạn `MaxCascadingPasses = 16`.
- [`PostgresWorkerLeaderLock.cs`](../../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/PostgresWorkerLeaderLock.cs) — khóa phiên `PumoDirect` và nhánh bypass pooler `6543` / `pgbouncer=true`.
- [`LeaderPeriodicWorker.cs`](../../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/LeaderPeriodicWorker.cs) — vòng lặp `PeriodicTimer` và `ExecutePerOwnerAsync`.
- [`ArchitectureFitnessTests.cs`](../../tests/api/ArchitectureFitnessTests.cs) — bài kiểm thử CI chặn phụ thuộc chéo schema.
