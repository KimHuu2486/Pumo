# Pumi Agent v1 · Quyết định kiến trúc và hợp đồng nội bộ

**Trạng thái đề xuất ở PR 02.** [PR 01](pumi-pr01-baseline.md) là mốc hành vi. [Kế hoạch tách dịch vụ](pumi-python-migration-plan.md) quy định thứ tự triển khai. PR này cung cấp [OpenAPI 3.1](../../apps/pumi-agent/contracts/v1/openapi.json) và [dữ liệu mẫu](../../apps/pumi-agent/contracts/v1/fixtures.json) để hai bên triển khai độc lập. Chưa có server Python hoặc lưu lượng thật qua các đường dẫn dưới đây.

## Quyết định

Giữ React → Pumo API và cả tám endpoint công khai. Pumo API là chủ sở hữu duy nhất của phiên đăng nhập, quyền truy cập, quota, requestId, bản nháp và ghi sổ. Tách ba thao tác nhận diện đang gọi Gemini thành dịch vụ FastAPI trong mạng riêng. LangGraph chọn nhánh theo endpoint, mỗi yêu cầu hợp lệ cần tối đa một lần gọi model. Không có tool ghi, bộ nhớ hội thoại, callback vào .NET hoặc kết nối database trong v1.

Cách chia này giữ các luồng xác nhận và hủy nháp hoạt động khi Agent dừng, đồng thời cho phép bật từng interface riêng. Đổi lại, một lần nhận diện thêm một chặng HTTP và cần quản lý xác thực, độ trễ và phiên bản giữa hai dịch vụ. Không chuyển toàn bộ PumiAssistantService vì khi đó Python phải phối hợp quota, truy vấn ví và transaction xác nhận xuyên dịch vụ.

### Đề xuất thay đoạn về Pumi trong NFR-06

[Đặc tả đang áp dụng](../template1-analysis/03-requirements-overview/03-non-functional-requirements.md) quy định gọi Gemini trong tiến trình .NET. Đề nghị nhóm duyệt đoạn thay thế dưới đây trước khi bật Agent cho người dùng. Giữ nguyên các phần còn lại của NFR-06.

> Backend nghiệp vụ chạy trên ASP.NET Core .NET 10, sử dụng EF Core/Npgsql với PostgreSQL 18. Module Pumi có thể ủy quyền nhận diện văn bản và hóa đơn cho dịch vụ Python FastAPI + LangGraph qua hợp đồng HTTP nội bộ có phiên bản. Pumo API quản lý truy cập, tính toán tài chính, hạn mức, nháp và giao dịch. Bộ phân tích cục bộ tiếp tục hỗ trợ văn bản khi không cấu hình dịch vụ AI. Trong giai đoạn chuyển đổi có thể chọn lại adapter Gemini trong .NET theo từng thao tác.

Không tự thay đổi tài liệu đã duyệt. NFR-02 vẫn đo đến khi hiển thị nháp hoặc câu trả lời, gồm cả thời gian AI. NFR-07 giữ nguyên 15 lượt/ngày theo Asia/Ho_Chi_Minh.

## Ba thao tác

| POST nội bộ                      | Interface .NET và use case                 | Dữ liệu gửi và nhận                                                                                                     |
| -------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `/internal/v1/interpret`         | IPumiAssistantAi · U502–U505 qua chat      | Gửi text, today và ba mảng tên đã lọc. Trả đủ 12 trường PumiAiIntentResult. C# quyết định phạm vi, số liệu và hành động |
| `/internal/v1/recognize/text`    | IPumiTextRecognizer · U502 qua drafts/text | Gửi text. Trả amountVnd, isExpense. .NET tiếp tục phân giải ngày và ghi chú                                             |
| `/internal/v1/recognize/receipt` | IReceiptRecognizer · U501 sau U506         | Gửi byte ảnh trực tiếp. Trả amountVnd, isExpense, date, merchant hoặc mã từ chối                                        |

Đường so sánh có cấu trúc `/assistant/compare` và các thao tác trên nháp đã có tiếp tục chạy trong .NET. Không gửi payload UI đến Agent.

### Hai thao tác bổ sung

PR #203 thêm hai thao tác vào cùng hợp đồng v1. Cả hai mặc định tắt và không ghi dữ liệu.

| POST nội bộ               | Cờ phía .NET           | Dữ liệu gửi và nhận                                                                                                                                  |
| ------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/internal/v1/agent/step` | `Pumi__Agent__Loop`    | Gửi today, messages, tools và style. Trả toolCalls hoặc text. .NET chỉ chạy các công cụ đọc có trong danh sách và kiểm tra số liệu trước khi trả lời |
| `/internal/v1/narrate`    | `Pumi__Agent__Narrate` | Gửi kind, text đã che số và names. Trả text diễn đạt lại. .NET từ chối câu làm đổi nghĩa và dùng lại câu mẫu                                         |

Mã lỗi giống `/internal/v1/interpret`: 400, 401, 502 và 504. [Hướng dẫn staging](pumi-agent-staging.md) có bảng cờ, thứ tự kiểm tra và cách khôi phục.

### Truyền dữ liệu

- Dùng `Authorization: Bearer <service-token>` riêng cho cặp dịch vụ, cấp từ kho bí mật. Không chuyển cookie hoặc JWT người dùng. Chỉ cho Pumo API gọi qua mạng nội bộ, dùng TLS giữa các máy. Không ghi header xác thực, nội dung câu hỏi, tên ví, ảnh hay phản hồi model vào log.
- `traceparent` theo W3C phiên bản 00. `X-Pumi-Operation-Id` là UUID mới cho mỗi lần gọi nội bộ, dùng nối log khi xử lý lỗi. Không thay thế requestId công khai. Không dùng các ID này làm nhãn metric.
- `X-Pumi-Deadline-Ms` là mốc hết hạn tuyệt đối, mili giây Unix UTC. .NET tính từ ngân sách còn lại sau thời gian chờ và trừ phần dành cho DB, truyền kết quả và render. Hai máy phải đồng bộ giờ. Agent từ chối trước khi gọi model nếu hết hạn, giới hạn thời gian còn lại theo cấu hình máy chủ và dừng khi client hủy. .NET vẫn đặt giới hạn cục bộ và truyền CancellationToken.
- JSON UTF-8 camelCase. Mọi thuộc tính khai báo đều bắt buộc có mặt, dùng null cho dữ liệu chưa biết. Không tự chuyển chuỗi thành số, không thay null bằng 0 hoặc false. Từ chối trường ngoài schema. Mọi thay đổi phá tương thích dùng đường dẫn phiên bản mới. Duy trì v1 đến hết giai đoạn rollback.
- .NET trim văn bản, chặn chuỗi trống, NUL và quá 500 đơn vị UTF-16 theo validator hiện tại. JSON Schema đếm Unicode code point. Python cần kiểm tra thêm giới hạn UTF-16 để khớp .NET khi có emoji. today là ngày nghiệp vụ do .NET cung cấp. Mảng tên trống gửi bằng [] và chỉ gồm tên được nhắc tới.
- HTTP công khai tiếp tục nhận ảnh base64. API giải mã và kiểm tra trước khi chuyển byte PNG hoặc JPEG tối đa 5.242.880 byte. Agent kiểm tra lại kích thước, loại và chữ ký. Trong fixture, bytesBase64 chỉ là cách lưu mẫu nhị phân cho test. Hai mẫu chữ ký ngắn không dùng để đánh giá chất lượng OCR.

### Chuẩn hóa đầu ra

[GeminiRecognizer](../../apps/modules/Pumi/Pumi.Infrastructure/GeminiRecognizer.cs) là mốc đối chiếu cho PR 04–05. Dữ liệu model thô và DTO truyền trên mạng có quy tắc khác nhau.

- Intent có sáu giá trị transaction, balance, cashflow, compare, budget, clarify. Chuẩn hóa chữ thường và khoảng trắng. Nhãn lạ có nội dung đi vào nhánh làm rõ như bộ điều phối cũ. Thiếu nhãn hoặc JSON không đọc được là lỗi kỹ thuật.
- Số tiền VND nguyên từ 1 đến 1.000.000.000.000.000. Giá trị số ngoài miền chuyển thành null trước khi tạo DTO. Không dùng số thập phân hay chuỗi số cho DTO. Giữ dấu hiệu số tiền gốc sai miền khi phân biệt hóa đơn chưa đủ dữ liệu với ảnh không đọc được.
- Với ngày từ model, nhận yyyy-MM-dd, dd/MM/yyyy hoặc dd-MM-yyyy. Nếu chuỗi dài hơn, adapter cũ còn thử đọc 10 ký tự đầu theo yyyy-MM-dd. Ngày sai thành null. Ngày hợp lệ gửi ISO yyyy-MM-dd. Trim và giới hạn ghi chú, merchant ở 200, gợi ý thực thể ở 120, lý do làm rõ ở 300 theo quy tắc adapter cũ.
- .NET tiếp tục xác minh dữ kiện và thông tin người dùng nhập. Một kết quả nhận diện thiếu trường vẫn có thể tạo nháp để sửa. Không dùng v1 để gửi lời khuyên, tổng số dư hoặc lệnh ghi.

## Phân loại lỗi và quota

Chỉ nhận phản hồi nghiệp vụ khi đúng thao tác, HTTP status và toàn bộ JSON hợp lệ. Lỗi có duy nhất trường code. Không gửi stack trace hoặc nguyên văn lỗi nhà cung cấp.

| HTTP nội bộ         | Mã                                      | Hành vi .NET                                                                           |
| ------------------- | --------------------------------------- | -------------------------------------------------------------------------------------- |
| 400                 | INVALID_REQUEST                         | Đầu vào nội bộ không hợp lệ, không tính lượt                                           |
| 401                 | UNAUTHORIZED                            | Lỗi xác thực dịch vụ, không đăng xuất người dùng                                       |
| 413, 415            | IMAGE_TOO_LARGE, INVALID_IMAGE          | Sai lệch sau kiểm tra tại .NET, không tính lượt                                        |
| 422 chỉ với receipt | MULTIPLE_RECEIPTS, UNREADABLE_RECEIPT   | Ánh xạ DraftRuleException đúng thông báo cũ, lưu phản hồi một lần và replay theo PR 01 |
| 502                 | MODEL_UNAVAILABLE, INVALID_MODEL_OUTPUT | Hỏng upstream hoặc sai dữ liệu model, không tính lượt                                  |
| 504                 | DEADLINE_EXCEEDED                       | Hết thời gian, không tính lượt nếu chưa có kết quả                                     |

Mọi lỗi kỹ thuật, status lạ, JSON không hợp lệ, 422 mặc định của FastAPI dạng detail hoặc mất kết nối đều đi theo đường lỗi kỹ thuật của adapter .NET, thông thường trả 502 công khai. Không biến lỗi kỹ thuật thành phản hồi làm rõ. Không đổi mã 400, 413 hoặc 503 được API công khai trả trước khi gọi Agent. Khi người dùng hủy, dùng cơ chế hủy hiện tại.

Không tự retry POST hoặc đổi provider sau khi gửi dữ liệu. Nếu mất phản hồi sau commit, client dùng lại requestId để .NET tìm kết quả cũ trước khi gọi AI. Khi rollback, tắt cờ thao tác cho các yêu cầu mới và giữ nguyên nháp đã lưu.

## Kiểm chứng và bàn giao

Chạy tại gốc repo với Python có jsonschema 4.26.0. Kiểm thử hợp đồng không cần Gemini, Docker hay database.

```powershell
python -B -m unittest discover -s apps/pumi-agent/contracts -v
dotnet test tests/api/Pumo.Api.Tests.csproj --filter "FullyQualifiedName~PumiAgentContractTests"
uvx openapi-spec-validator apps/pumi-agent/contracts/v1/openapi.json
```

- [Python](../../apps/pumi-agent/contracts/test_contract.py) kiểm tra schema của từng thao tác, mẫu hợp lệ, ngày, giới hạn tiền, dữ liệu riêng tư ngoài schema và trường hợp 422 không đúng cấu trúc.
- [C#](../../tests/api/PumiAgentContractTests.cs) đọc lại cùng tệp JSON qua các DTO hiện hành và kiểm tra giới hạn tiền với InputRules.MaxVnd. Đây là kiểm tra tương thích dữ liệu, chưa kiểm tra hành vi HTTP của server tương lai.
- PR 03–05 cần dùng lại fixture cho HTTP FastAPI, kiểm tra xác thực, deadline, giới hạn byte ảnh, ngày sai, null và mã lỗi. PR 06 cần kiểm tra ánh xạ mã lỗi qua adapter thật. PR 08 chạy lại ma trận PR 01 với PostgreSQL và cả hai provider.
