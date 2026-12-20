# PR 01 · Mốc đối chiếu Pumi trước khi chuyển sang Python

Mốc mã nguồn `0b5a0f8ca8a9b0746c85238e03f1f3ca86d29100` của `origin/main` tại thời điểm tạo nhánh. Đây là mốc tích hợp thay cho SHA khảo sát ban đầu trong [kế hoạch](pumi-python-migration-plan.md). Phạm vi PR 01 chỉ gồm test và tài liệu. Không đổi cấu hình chạy, dữ liệu ứng dụng hay endpoint.

## Hợp đồng bên ngoài

Tiền tố `/api/v1/pumi`, tài khoản có vai trò User. Danh tính đến từ principal, không có trường userId trong request. Các trường có dấu ? có thể null. Bốn POST nhận diện và phân tích dùng chính sách `pumi-ai`. Xem [endpoint](../../apps/modules/Pumi/Pumi.API/PumiEndpoints.cs) và [DTO](../../apps/modules/Pumi/Pumi.Contracts/PumiContracts.cs) tại SHA trên.

| Phương thức và đường dẫn      | Đầu vào                                                                                | Kết quả thành công                        |
| ----------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------- |
| GET /usage/today              | Không                                                                                  | 200, số lượt nguyên                       |
| GET /drafts/{id}              | GUID trên path                                                                         | 200, DraftSummary và lựa chọn còn hợp lệ  |
| POST /drafts/text             | requestId, text                                                                        | 200, DraftSummary                         |
| POST /drafts/receipt          | requestId, mimeType, image dạng base64                                                 | 200, DraftSummary có expiresAt sau 24 giờ |
| POST /assistant/query         | requestId, text                                                                        | 200, PumiAssistantResponse                |
| POST /assistant/compare       | requestId, firstFrom, firstTo, secondFrom, secondTo, sourceWalletId?, purposeWalletId? | 200, PumiAssistantResponse, tính tại .NET |
| POST /drafts/{id}/cancel      | GUID trên path                                                                         | 204, không có body                        |
| PUT /drafts/{id}/confirmation | sourceWalletId, purposeWalletId?, goalId?, isExpense, amountVnd, occurredAt, note?     | 200, DraftSummary có transactionId        |

Không gộp hai đường nhận văn bản. `/drafts/text` trả nháp trực tiếp, còn `/assistant/query` có kind, message, usageToday và các nhánh draft, clarify, answer, compare, suggestion. Khi kiểm thử, giữ cả trường null trong JSON. Số dư chưa xác định khác số dư 0. Số tiền và quyền phân bổ lấy từ backend.

## Dữ liệu đối chiếu có thể chạy lại

Hai [ca mới](../../tests/api/PumiMigrationBaselineTests.cs) tạo tài khoản và DB riêng cho từng ca. HTTP đi qua ASP.NET Core TestServer, DI, parser Gemini thật và PostgreSQL. Thay transport đi Gemini bằng phản hồi cố định. Dữ liệu ảnh chỉ mô phỏng chữ ký JPEG để kiểm tra đường truyền và parser. Chất lượng đọc ảnh thật cần đo ở PR 09.

### Hóa đơn và lỗi

| Bước                                     | HTTP              | Lần gọi Gemini lũy kế | Nháp | Tương tác | Lượt | Bút toán |
| ---------------------------------------- | ----------------- | --------------------: | ---: | --------: | ---: | -------: |
| AI báo nhiều hóa đơn                     | 422               |                     1 |    0 |         1 |    1 |        0 |
| Gửi lại đúng ID và ảnh                   | 422               |                     1 |    0 |         1 |    1 |        0 |
| ID mới, JSON model hỏng                  | 502               |                     2 |    0 |         1 |    1 |        0 |
| Thử lại ID vừa lỗi, đọc được 42.000 đồng | 200               |                     3 |    1 |         1 |    2 |        0 |
| Gửi lại sau thành công                   | 200, cùng ID nháp |                     3 |    1 |         1 |    2 |        0 |

**Điểm cần giữ khi thiết kế mã lỗi PR 02.** Phản hồi nghiệp vụ đã lưu có thể trả HTTP 422 và vẫn tính lượt. Không suy ra cách trừ quota chỉ từ status HTTP. Ảnh sai chữ ký bị chặn trước nhận diện, lỗi vận chuyển hoặc JSON hỏng không tạo lượt. Không ánh xạ mọi 422 của FastAPI thành từ chối nghiệp vụ.

### Đổi nhà cung cấp và xác nhận nháp

| Bước                                           | Nháp | Tương tác | Lượt | Bút toán | Điều kiện                                  |
| ---------------------------------------------- | ---: | --------: | ---: | -------: | ------------------------------------------ |
| Tạo ví Tiền mặt có 500.000 đồng                |    0 |         0 |    0 |        0 | Tài khoản thử mới                          |
| Chi 50k ăn trưa rồi hỏi số dư                  |    1 |         1 |    2 |        0 | Câu trả lời vẫn là 500.000 đồng            |
| API host thứ hai dùng local, gửi lại cả hai ID |    1 |         1 |    2 |        0 | Cùng ID nháp, JSON câu trả lời tương đương |
| Chọn ví mục đích Ăn uống, xác nhận hai lần     |    1 |         1 |    2 |        1 | Cùng transactionId                         |

Hai host dùng chung DB trong một tiến trình test. Chưa chứng minh cạnh tranh giữa hai tiến trình độc lập. PR 08 phải lặp lại với Python và chạy riêng hai replica .NET.

## Bằng chứng và cách tái hiện

Dùng .NET SDK 10.0.403, PostgreSQL 18.7 trong Docker chỉ bind loopback, Vitest và Chrome trên Windows. Đặt `PUMO_TEST_POSTGRES` bằng chuỗi kết nối tới DB tạm biệt lập, có quyền tạo DB thử. Không dùng DB cá nhân hay production. Chạy tuần tự các bộ Playwright để không chia sẻ vòng đời Vite.

```powershell
if (-not $env:PUMO_TEST_POSTGRES) { throw 'Thiếu PostgreSQL thử nghiệm' }
dotnet test tests/api/Pumo.Api.Tests.csproj --filter "FullyQualifiedName~Pumi|FullyQualifiedName~DraftWorkflow|FullyQualifiedName~Receipt|FullyQualifiedName~GeminiAdapter|FullyQualifiedName~TransactionTextParser"
dotnet test tests/api/Pumo.Api.Tests.csproj --no-build
pnpm exec vitest run apps/web/src/features/pumi apps/web/src/app/domain/phase2-pumi.test.ts
pnpm exec playwright test --config playwright.api.config.ts tests/e2e-api/pumi-assistant.spec.ts
pnpm exec playwright test --workers 3 tests/e2e/phase2-pumi.spec.ts tests/e2e/pumi-panel.spec.ts tests/e2e/pumi-launcher.spec.ts tests/e2e/pumi-chat-polish.spec.ts
```

| Bộ kiểm thử         | Kết quả | Ý nghĩa                                                                                                  |
| ------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| .NET trước thay đổi | 58/58   | Bộ lọc Pumi, DraftWorkflow và Receipt                                                                    |
| .NET sau thay đổi   | 96/96   | Thêm hai ca mới và mở rộng bộ lọc với GeminiAdapter và TransactionTextParser. Không cộng với 58 ca trên  |
| Vitest              | 33/33   | Mapper, draft, prompt, camera và các quy tắc giao diện                                                   |
| Playwright API mode | 7/7     | Vite và Node mock, không dùng DB thật                                                                    |
| Toàn bộ API         | 354/354 | Không có ca bị bỏ qua. Sau khi bổ sung kiểm tra số dư cuối và trạng thái trung gian, chạy lại nhóm 96/96 |
| Playwright sandbox  | 40/40   | Chạy lại toàn bộ desktop và mobile sau khi sửa cách chờ vị trí nút nổi và chọn ảnh                       |

### Điểm thay đổi trong test trình duyệt

- [Nút nổi](../../tests/e2e/pumi-launcher.spec.ts) có thể vẫn di chuyển khi viewport vừa đổi. Lần đầu cạnh phải đo được 393,50 px trong màn 390 px. Kiểm tra lại cả bốn cạnh trong tối đa 2 giây, không nới biên. Đã đạt trên cả desktop và mobile ở lần chạy toàn bộ sau đó.
- [Hủy nháp](../../tests/e2e/pumi-panel.spec.ts) từng chờ input ẩn sau khi bật hộp chọn ảnh trong dialog mobile. Đăng ký sự kiện filechooser trước khi click và cấp ảnh cho chính hộp chọn đó. Vẫn kiểm tra trạng thái đã hủy, màu và việc ẩn cả hai nút. Chạy riêng bằng `pnpm exec playwright test tests/e2e/pumi-panel.spec.ts --grep "cancelled draft"`.

### Những gì chưa thể kết luận

- Mốc này chưa đo Gemini thật, độ trễ đầu cuối NFR-02 hay camera thiết bị thật. Bài test Playwright API dùng server giả lập Node. Không dùng các số liệu này để duyệt phát hành Python.
- Bản build hiện báo NU1903 cho `Microsoft.Bcl.Cryptography 10.0.2`. Xử lý nâng cấp dependency riêng để giữ mốc đối chiếu.
- PR 02 cần chốt hợp đồng nội bộ ba thao tác, ánh xạ lỗi và thay đổi ràng buộc kiến trúc NFR. Giữ nguyên ma trận công khai này khi chạy lại với adapter Python.
