# Pumi Agent · Khởi chạy server nội bộ

PR 03 bổ sung tiến trình FastAPI và LangGraph độc lập. Pumo API vẫn gọi adapter hiện tại. Không cần khởi động server này để chạy web, xác nhận nháp hay sử dụng Pumi trong .NET.

**Giới hạn của PR 03.** Server chỉ kiểm tra cấu hình, xác thực, metadata, thời hạn và chọn nhánh. Chưa đọc nội dung văn bản hoặc ảnh, chưa gọi Gemini và không kết nối database. Các nhánh trả 502 MODEL_UNAVAILABLE có chủ đích. PR 04 bổ sung interpret và text, PR 05 bổ sung OCR. Chưa bật chuyển lưu lượng từ .NET.

## Chạy cục bộ

Dùng Python 3.12 và uv. Chạy từ thư mục gốc repository trong PowerShell.

```powershell
Set-Location apps/pumi-agent
uv sync --locked
uv run --frozen uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000 --no-access-log
```

Các biến môi trường được đọc một lần khi khởi động. Không cần khóa thật để chạy thử. Dùng ba giá trị giả trong một shell riêng nếu cần kiểm tra trạng thái đã cấu hình. Không đưa khóa thật vào câu lệnh, file theo dõi bằng Git hoặc log.

```powershell
$env:PUMI_SERVICE_TOKEN = [guid]::NewGuid().ToString('N')
$env:PUMI_GEMINI_KEY = 'local-placeholder'
$env:PUMI_GEMINI_MODEL = 'local-placeholder'
uv run --frozen uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000 --no-access-log
```

| Biến               | Ý nghĩa                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| PUMI_SERVICE_TOKEN | Bearer token riêng cho giao tiếp dịch vụ. Dùng chuỗi ASCII in được, không có khoảng trắng. Không chuyển JWT người dùng |
| PUMI_GEMINI_KEY    | Khóa nhà cung cấp dành cho tiến trình Python. PR 03 chỉ kiểm tra có giá trị                                            |
| PUMI_GEMINI_MODEL  | Tên model sẽ dùng cho các adapter                                                                                      |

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
| POST /internal/v1/recognize/receipt | Nhận diện hóa đơn                                                                                                                     |

Cả ba POST dùng [hợp đồng nội bộ v1](../../docs/guides/pumi-agent-contract.md). Server xác thực trước khi xử lý dữ liệu, kiểm tra một giá trị cho mỗi header bắt buộc và chọn nhánh theo đường dẫn. Token thiếu hoặc sai trả 401. Metadata thiếu hoặc sai trả 400. Deadline hết hạn trả 504. Giới hạn xử lý trong server là thời gian còn lại hoặc 5 giây nếu thời gian còn lại lớn hơn. Đây là trần nội bộ, chưa phải phép đo hiệu năng đầu cuối.

Graph dùng chung trong vòng đời ứng dụng, không lưu checkpoint. State của từng yêu cầu chỉ có thao tác và deadline, thêm mã lỗi khi kết thúc. Không có endpoint ghi sổ, đọc DB hoặc gửi kết quả ngược về .NET. Mọi phản hồi ở giai đoạn này đều không tạo lượt Pumi.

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
