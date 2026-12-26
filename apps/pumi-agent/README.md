# Pumi Agent · Khởi chạy server nội bộ

FastAPI và LangGraph chạy độc lập. Mặc định Pumo API dùng các adapter .NET hiện tại. Không cần khởi động Agent để chạy web, xác nhận nháp hay sử dụng Pumi với cấu hình mặc định.

## Chọn provider trong Pumo API

Từ PR 06, [adapter .NET](../modules/Pumi/Pumi.Infrastructure/PythonAgentClient.cs) có thể chuyển riêng từng thao tác sang Agent. Ba cờ đều mặc định là `false`. Pumo API đọc cấu hình lúc khởi động.

| Biến môi trường của Pumo API | Khi bật                                |
| ---------------------------- | -------------------------------------- |
| `Pumi__Agent__Interpret`     | Phân tích yêu cầu chat                 |
| `Pumi__Agent__Text`          | Nhận diện nháp văn bản qua drafts/text |
| `Pumi__Agent__Receipt`       | Nhận diện ảnh hóa đơn                  |

Khi bật ít nhất một cờ, đặt `Pumi__Agent__BaseUrl` thành địa chỉ gốc của Agent, ví dụ `http://127.0.0.1:8000` trên cùng máy. Dùng HTTPS ngoài loopback. Cấp `Pumi__Agent__ServiceToken` và `PUMI_SERVICE_TOKEN` cùng giá trị qua kho bí mật. Cấu hình thiếu hoặc không hợp lệ sẽ dừng khởi động API. Khóa Gemini của Python chỉ cấp cho Agent.

`Pumi__Agent__BudgetMs` mặc định 4.500 ms, nhận giá trị từ 1 đến 4.999 ms. Adapter trừ thời gian đã qua từ đầu request khi có Activity của ASP.NET Core. Phần dự phòng 500 ms là giá trị ban đầu để thử nghiệm, cần đo lại theo NFR-02. Khi hết hạn hoặc mất kết nối, adapter không thử lại hay đổi provider trong cùng yêu cầu.

Để quay lại, tắt cờ tương ứng và khởi động lại Pumo API. Giữ khóa và model Gemini .NET nếu cần quay về Gemini. Khi không có khóa .NET, các thao tác đã tắt dùng chat và phân tích văn bản cục bộ, OCR đã tắt trả 503. Bản nháp, hạn mức và xác nhận giao dịch vẫn do .NET quản lý.

## Chạy cục bộ

Dùng Python 3.12 và uv. Chạy từ thư mục gốc repository trong PowerShell.

```powershell
Set-Location apps/pumi-agent
uv sync --locked
uv run --frozen uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000 --no-access-log
```

Các biến môi trường được đọc một lần khi khởi động. Dùng ba giá trị giả trong một shell riêng để thử health check. Không gửi câu hỏi hoặc ảnh thật khi thử cấu hình giả vì cả ba POST có thể gửi dữ liệu tới Google. Dùng pytest bên dưới để kiểm tra luồng nhận diện ngoại tuyến. Không đưa khóa thật vào câu lệnh, file theo dõi bằng Git hoặc log.

```powershell
$env:PUMI_SERVICE_TOKEN = [guid]::NewGuid().ToString('N')
$env:PUMI_GEMINI_KEY = 'local-placeholder'
$env:PUMI_GEMINI_MODEL = 'local-placeholder'
uv run --frozen uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000 --no-access-log
```

| Biến               | Ý nghĩa                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| PUMI_SERVICE_TOKEN | Bearer token riêng cho giao tiếp dịch vụ. Dùng chuỗi ASCII in được, không có khoảng trắng. Không chuyển JWT người dùng |
| PUMI_GEMINI_KEY    | Khóa Gemini cấp riêng cho tiến trình Python qua kho bí mật                                                             |
| PUMI_GEMINI_MODEL  | Tên model Gemini có hỗ trợ structured output, không kèm tiền tố models/                                                |

## Kiểm tra từ shell thứ hai

```powershell
Invoke-WebRequest http://127.0.0.1:8000/health/live
Invoke-WebRequest http://127.0.0.1:8000/health/ready -SkipHttpErrorCheck
```

| Đường dẫn                           | Phản hồi                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| GET /health/live                    | 200 khi tiến trình HTTP hoạt động                                                                                                     |
| GET /health/ready                   | 200 nếu đã biên dịch graph và có đủ ba biến, 503 nếu thiếu. Không xác minh khóa với Gemini và không chứng minh nhận diện đã hoạt động |
| POST /internal/v1/interpret         | Phân loại yêu cầu chat                                                                                                                |
| POST /internal/v1/recognize/text    | Nhận diện nháp văn bản                                                                                                                |
| POST /internal/v1/recognize/receipt | Nhận diện một hóa đơn từ ảnh PNG hoặc JPEG                                                                                            |

Cả ba POST dùng [hợp đồng nội bộ v1](../../docs/guides/pumi-agent-contract.md). Server xác thực trước khi xử lý dữ liệu, kiểm tra một giá trị cho mỗi header bắt buộc và chọn nhánh theo đường dẫn. Token thiếu hoặc sai trả 401. Metadata thiếu hoặc sai trả 400. Deadline hết hạn trả 504. Giới hạn xử lý trong server là thời gian còn lại hoặc 5 giây nếu thời gian còn lại lớn hơn. Đây là trần nội bộ, chưa phải phép đo hiệu năng đầu cuối.

Graph và HTTP client dùng chung trong vòng đời ứng dụng. Từng yêu cầu có ngữ cảnh riêng, tắt tracing LangSmith trong lúc xử lý và không lưu checkpoint. Máy chủ không ghi sổ, không tự tính quota và không gọi ngược .NET.

## Nhận diện văn bản

- `interpret` nhận text, today và ba mảng tên đã lọc. Chỉ chuyển tên được nhắc tới, bỏ mảng trống. Backend .NET vẫn phải xác minh ví, mục tiêu và ngày trước khi sử dụng kết quả. Đầu ra luôn có đủ 12 trường của InterpretResult.
- `recognize/text` chỉ nhận text, trả amountVnd và isExpense. Giữ null khi chưa biết số tiền hoặc chiều giao dịch. Giá trị false là khoản thu.
- Một lần gọi Gemini cho mỗi yêu cầu hợp lệ còn thời gian. Không tự thử lại POST. Lỗi đầu vào trả 400 INVALID_REQUEST trước khi gọi. Lỗi kết nối hoặc HTTP không thành công trả 502 MODEL_UNAVAILABLE. Phản hồi model sai cấu trúc trả 502 INVALID_MODEL_OUTPUT. Lỗi thời hạn trả 504 DEADLINE_EXCEEDED. Kết nối đầu vào bị ngắt trong khi chờ sẽ hủy tác vụ gọi model.
- [Bộ mẫu v1](../../contracts/pumi-agent/v1/fixtures.json) mô tả dữ liệu trên đường truyền. [Các ca văn bản](tests/test_text.py) dùng transport giả lập, kiểm tra prompt, số lần gọi, trường tiền, giới hạn UTF-16, ngày và cách xử lý lỗi. Chất lượng nhận diện với Gemini thật và độ trễ NFR-02 cần đánh giá riêng ở PR 09.

## Nhận diện hóa đơn

Gửi trực tiếp byte ảnh với `Content-Type` là `image/png` hoặc `image/jpeg`. Agent kiểm tra chữ ký như Pumo API và đếm byte trong lúc đọc, kể cả khi thiếu `Content-Length`. Ảnh vượt 5.242.880 byte trả 413 IMAGE_TOO_LARGE. MIME hoặc chữ ký sai trả 415 INVALID_IMAGE. Cả hai trường hợp đều dừng trước khi gọi Gemini.

Ảnh nhiều hóa đơn trả 422 MULTIPLE_RECEIPTS. Ảnh không đọc được trả 422 UNREADABLE_RECEIPT. Khi nhận diện được một phần, Agent trả 200 với amountVnd, isExpense, date và merchant. Số tiền ngoài miền chuyển thành null để .NET yêu cầu bổ sung. Lỗi kỹ thuật và thời hạn dùng cùng quy tắc với văn bản.

[Kiểm thử OCR](tests/test_receipt.py) dùng ảnh tổng hợp và giả lập phản hồi Gemini để kiểm tra byte gửi đi và cách xử lý kết quả. Đánh giá độ chính xác của model thật thuộc PR 09.

## Docker và kiểm thử

Từ thư mục `apps/pumi-agent`, chạy bản độc lập. Lệnh dưới không cấp credentials nên readiness trả 503. Healthcheck trong image dùng liveness. Chỉ bind loopback, không công khai cổng nội bộ.

```powershell
docker build -t pumi-agent:local .
docker run --rm -p 127.0.0.1:8000:8000 pumi-agent:local
```

Chạy kiểm thử trong checkout đầy đủ để đọc được [mẫu v1](../../contracts/pumi-agent/v1/fixtures.json).

```powershell
uv run --frozen ruff check .
uv run --frozen ruff format --check .
uv run --frozen pytest -q
```

[Workflow riêng](../../.github/workflows/pumi-agent.yml) kiểm tra lockfile, lint, test và Docker với mạng bị tắt khi chạy container. Aspire, triển khai môi trường dùng chung và chuyển provider theo từng cờ vẫn theo [kế hoạch](../../docs/guides/pumi-python-migration-plan.md).
