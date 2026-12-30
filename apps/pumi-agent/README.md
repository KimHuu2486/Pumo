**Tiếng Việt** · [English](../../en/apps/pumi-agent/README.md)

# Pumi Agent · Khởi chạy server nội bộ

FastAPI và LangGraph chạy độc lập. Mặc định Pumo API dùng các adapter .NET hiện tại. Không cần khởi động Agent để chạy web, xác nhận nháp hay sử dụng Pumi với cấu hình mặc định.

## Chọn provider trong Pumo API

Từ PR 06, [adapter .NET](../modules/Pumi/Pumi.Infrastructure/PythonAgentClient.cs) có thể chuyển riêng từng thao tác sang Agent. Các cờ đều mặc định là `false`. Pumo API đọc cấu hình lúc khởi động.

| Biến môi trường của Pumo API | Khi bật                                 |
| ---------------------------- | --------------------------------------- |
| `Pumi__Agent__Interpret`     | Phân tích yêu cầu chat                  |
| `Pumi__Agent__Text`          | Nhận diện nháp văn bản qua drafts/text  |
| `Pumi__Agent__Receipt`       | Nhận diện ảnh hóa đơn                   |
| `Pumi__Agent__Loop`          | Chọn công cụ đọc dữ liệu cho câu hỏi mở |
| `Pumi__Agent__Narrate`       | Diễn đạt lại câu trả lời mẫu            |

Khi tự vận hành Agent, đặt `Pumi__Agent__BaseUrl` thành địa chỉ gốc, ví dụ `http://127.0.0.1:8000` trên cùng máy. Dùng HTTPS ngoài loopback. Cấp `Pumi__Agent__ServiceToken` và `PUMI_SERVICE_TOKEN` cùng giá trị qua kho bí mật. Cấu hình thiếu hoặc không hợp lệ sẽ dừng khởi động API khi bật cờ. Khóa Gemini của Python chỉ cấp cho Agent.

`Pumi__Agent__BudgetMs` mặc định 4.500 ms, nhận giá trị từ 1 đến 4.999 ms. Adapter trừ thời gian đã qua từ đầu request khi có Activity của ASP.NET Core. Phần dự phòng 500 ms là giá trị ban đầu để thử nghiệm, cần đo lại theo NFR-02. Khi hết hạn hoặc mất kết nối, adapter không thử lại hay đổi provider trong cùng yêu cầu.

Để quay lại, tắt cờ tương ứng và khởi động lại Pumo API. Giữ khóa và model Gemini .NET nếu cần quay về Gemini. Khi không có khóa .NET, các thao tác đã tắt dùng chat và phân tích văn bản cục bộ, OCR đã tắt trả 503. Bản nháp, hạn mức và xác nhận giao dịch vẫn do .NET quản lý.

## Chạy với Aspire

Nếu cả ba cờ tắt, AppHost bỏ qua Agent. Để thử riêng nháp văn bản, cấp `PUMI_GEMINI_KEY` và `PUMI_GEMINI_MODEL` qua môi trường của AppHost, để trống `Pumi__Agent__BaseUrl` và chạy từ gốc repo với Docker đang hoạt động.

```powershell
$env:Pumi__Agent__Text = 'true'
$env:VITE_PUMO_API_MODE = 'true'
pnpm dev
```

[AppHost](../../apphost.cs) build Dockerfile của Agent, chọn cổng nội bộ, tạo token mới mỗi lần chạy và truyền địa chỉ cho API. Không dùng cổng 8000 cố định trên máy chủ. `PUMO_LAN` chỉ áp dụng cho web và API. Kiểm tra `/health/ready` trên dashboard trước khi thử nhận diện. API và web không chờ Agent sẵn sàng, do đó vẫn có thể xác nhận hoặc hủy nháp khi Agent gặp sự cố.

Nếu đã cấu hình BaseUrl, Aspire dùng dịch vụ có sẵn và yêu cầu ServiceToken tương ứng, bỏ qua việc tạo container. Có thể đặt các cờ và cấu hình phía API qua user secrets `pumo-api-development`. Biến môi trường được ưu tiên. [Mẫu cấu hình](../../.env.example) liệt kê biến cho từng tiến trình.

## Chạy cục bộ độc lập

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
| POST /internal/v1/agent/step        | Chọn công cụ đọc hoặc trả lời bằng lời                                                                                                |
| POST /internal/v1/narrate           | Diễn đạt lại câu mẫu đã che số                                                                                                        |

Các POST này dùng [hợp đồng nội bộ v1](contracts/v1/openapi.json). Server xác thực trước khi xử lý dữ liệu, kiểm tra một giá trị cho mỗi header bắt buộc và chọn nhánh theo đường dẫn. Token thiếu hoặc sai trả 401. Metadata thiếu hoặc sai trả 400. Deadline hết hạn trả 504. Agent dùng thời gian còn lại và áp trần 5 giây mặc định. OCR có thể cấu hình trần riêng. Đây là trần nội bộ, chưa phải phép đo hiệu năng đầu cuối.

Graph và HTTP client dùng chung trong vòng đời ứng dụng. Từng yêu cầu có ngữ cảnh riêng, tắt tracing LangSmith trong lúc xử lý và không lưu checkpoint. Máy chủ không ghi sổ, không tự tính quota và không gọi ngược .NET.

## Nhận diện văn bản

- `interpret` nhận text, today và ba mảng tên đã lọc. Chỉ chuyển tên được nhắc tới, bỏ mảng trống. Backend .NET vẫn phải xác minh ví, mục tiêu và ngày trước khi sử dụng kết quả. Đầu ra luôn có đủ 12 trường của InterpretResult.
- `recognize/text` chỉ nhận text, trả amountVnd và isExpense. Giữ null khi chưa biết số tiền hoặc chiều giao dịch. Giá trị false là khoản thu.
- Khi Gemini trả 429, Agent giữ mã 502 MODEL_UNAVAILABLE và gửi thêm `Retry-After` theo giây. Mỗi tiến trình dùng chung thời gian chờ cho các thao tác dùng cùng model và khóa. Ưu tiên `Retry-After` dạng số giây rồi đến `google.rpc.RetryInfo`, làm tròn lên, giới hạn 1–60 giây và mặc định 5 giây nếu không đọc được. Đây là thời điểm có thể thử lại, không đảm bảo Gemini đã cấp lại hạn mức. Lỗi kỹ thuật không tiêu lượt Pumi. Yêu cầu đã gửi đến Gemini có thể vẫn hoàn tất. Yêu cầu mới hoặc đang chờ suất OCR không gọi Gemini trong khoảng này. Không giữ ảnh trong hàng đợi để tự gửi lại.
- Tối đa một lần gọi Gemini cho mỗi yêu cầu hợp lệ còn thời gian. Không tự thử lại POST. Lỗi đầu vào trả 400 INVALID_REQUEST trước khi gọi. Lỗi kết nối hoặc HTTP không thành công trả 502 MODEL_UNAVAILABLE. Phản hồi model sai cấu trúc trả 502 INVALID_MODEL_OUTPUT. Lỗi thời hạn trả 504 DEADLINE_EXCEEDED. Kết nối đầu vào bị ngắt trong khi chờ sẽ hủy tác vụ gọi model.
- [Bộ mẫu v1](contracts/v1/fixtures.json) mô tả dữ liệu trên đường truyền. [Các ca văn bản](tests/test_text.py) dùng transport giả lập, kiểm tra prompt, số lần gọi, trường tiền, giới hạn UTF-16, ngày và cách xử lý lỗi. Chất lượng nhận diện với Gemini thật và độ trễ NFR-02 cần đánh giá riêng ở PR 09.

## Nhận diện hóa đơn

Gửi trực tiếp byte ảnh với `Content-Type` là `image/png` hoặc `image/jpeg`. Agent kiểm tra chữ ký như Pumo API và đếm byte trong lúc đọc, kể cả khi thiếu `Content-Length`. Ảnh vượt 5.242.880 byte trả 413 IMAGE_TOO_LARGE. MIME hoặc chữ ký sai trả 415 INVALID_IMAGE. Cả hai trường hợp đều dừng trước khi gọi Gemini.

Ảnh nhiều hóa đơn trả 422 MULTIPLE_RECEIPTS. Ảnh không đọc được trả 422 UNREADABLE_RECEIPT. Khi nhận diện được một phần, Agent trả 200 với amountVnd, isExpense, date và merchant. Số tiền ngoài miền chuyển thành null để .NET yêu cầu bổ sung. Lỗi kỹ thuật và thời hạn dùng cùng quy tắc với văn bản.

[Kiểm thử OCR](tests/test_receipt.py) dùng ảnh tổng hợp và giả lập phản hồi Gemini để kiểm tra byte gửi đi và cách xử lý kết quả. Đánh giá độ chính xác của model thật thuộc PR 09.

## Tối ưu OCR tùy chọn

Trên API, đặt `Pumi__Agent__ReceiptBudgetMs=10000` (cho OCR) và `Pumi__Agent__StepBudgetMs=9000` (cho `/internal/v1/agent/step`, mặc định `9000`). Trên Agent, đặt `PUMI_RECEIPT_TIMEOUT_MS=10000`, `PUMI_STEP_TIMEOUT_MS=9000` và `PUMI_OPTIMIZE_RECEIPTS=true`. Khởi động lại cả hai tiến trình. Mỗi giới hạn OCR hoặc bước Agent chấp nhận từ 1 đến 10.000 ms. Khi không cấu hình OCR, API dùng `Pumi__Agent__BudgetMs` (4.500 ms mặc định), Agent áp trần 5.000 ms và gửi ảnh gốc. Các endpoint `interpret`, `recognize/text` và `narrate` luôn dùng ngân sách chung.

API tính deadline từ lúc nhận yêu cầu, bao gồm thời gian chờ, tải ảnh và xử lý. Agent dùng mốc sớm hơn giữa deadline API và trần riêng. Lưu nháp và trả kết quả có thể cộng thêm thời gian. Tăng thời hạn không giải quyết lỗi quota của nhà cung cấp.

Trên Agent, `PUMI_RECEIPT_CONCURRENCY=4` cho phép mỗi worker gọi Gemini tối đa 4 lần đồng thời cho OCR. Mặc định `0` tắt giới hạn này. Thời gian chờ nằm trong deadline gốc. Yêu cầu đã hết hạn khi đang chờ không gọi model. Các lỗi từ Google không được tự động thử lại.

Tối ưu chỉ thay đổi ảnh gửi từ Agent tới Gemini. API vẫn kiểm tra ảnh gốc, giới hạn 5 MiB và dùng dấu vân tay ban đầu để nhận biết yêu cầu trùng. Một luồng xử lý ảnh từ 256 KiB trở lên, giới hạn giải mã 5 triệu pixel sau khi giảm mẫu JPEG. Với ảnh phù hợp, cạnh dài tối đa 2.048 pixel. Agent giữ ảnh gốc nếu bản mới không nhỏ hơn, ảnh quá hẹp, cần xoay theo EXIF hoặc không thể xử lý an toàn. Kiểm tra độ chính xác trên mẫu hóa đơn thực trước khi bật rộng rãi.

## Giới hạn bộ nhớ khi chạy chung container ở local

Đặt `Pumi__ReceiptConcurrency=10` trên API để xử lý tối đa 10 yêu cầu OCR cùng lúc. Tối đa 2 yêu cầu trong nhóm này được đọc và giải mã JSON cùng lúc. Sau khi giải mã, API trả bộ đệm và nhường suất đọc ngay để ảnh tiếp theo có thể được đọc trong khi Agent nhận diện ảnh trước. Khi hết suất xử lý, tối đa 12 yêu cầu chờ theo thứ tự đến. Nếu hàng đợi đầy, API trả HTTP 429 với `Retry-After: 1`. Thời gian chờ được tính vào ngân sách 4.500 ms mặc định. Giá trị `0` (mặc định) giữ cách đọc JSON chuẩn của ASP.NET Core. Giới hạn ảnh vẫn là 5 MiB.

Cấu hình thử nghiệm cho 0,5 CPU và 512 MiB, không swap, dùng một tiến trình API và một worker Uvicorn trên loopback. PostgreSQL chạy riêng.

- Đặt `Pumi__WarmReceiptQueries=true` để khởi tạo truy vấn nháp, quota và ví sau khi chạy migration, trước khi API nhận yêu cầu. Bước này chỉ đọc với mã ngẫu nhiên, không gọi Agent. Mặc định tắt. Khi bật, cần có sẵn schema Pumi và Ledger, lỗi truy vấn sẽ khiến API không khởi động.
- API dùng `DOTNET_GCHeapHardLimit=b000000` (hex, 176 MiB cho managed heap), `DOTNET_GCConserveMemory=9`, `DOTNET_TieredPGO=0` và `DOTNET_SYSTEM_BUFFERS_SHAREDARRAYPOOL_MAXARRAYSPERPARTITION=1`.
- Cả hai tiến trình dùng `MALLOC_ARENA_MAX=2`. Agent dùng thêm `MALLOC_MMAP_THRESHOLD_=131072`.
- Với worker Uvicorn chỉ nghe trên loopback, thêm `--timeout-keep-alive 75` để giữ kết nối HTTP nhàn rỗi giữa các đợt tải. Tùy chọn này không thay đổi thời hạn xử lý yêu cầu.

Đo `memory.peak` và `memory.events` của cgroup toàn container. Kiểm tra thêm tỷ lệ thành công khi vừa khởi động và khi có nhiều ảnh lớn vì giới hạn CPU có thể gây hết thời gian chờ.

## Docker và kiểm thử

Từ thư mục `apps/pumi-agent`, chạy bản độc lập. Lệnh dưới không cấp credentials nên readiness trả 503. Healthcheck trong image dùng liveness. Chỉ bind loopback, không công khai cổng nội bộ.

```powershell
docker build -t pumi-agent:local .
docker run --rm -p 127.0.0.1:8000:8000 pumi-agent:local
```

Chạy kiểm thử trong checkout đầy đủ để đọc được [mẫu v1](contracts/v1/fixtures.json).

```powershell
uv run --frozen ruff check .
uv run --frozen ruff format --check .
uv run --frozen pytest -q
```

## Đóng gói và triển khai riêng

[Workflow riêng](../../.github/workflows/pumi-agent.yml) kiểm tra lockfile, lint, test và Docker với mạng bị tắt khi chạy container. Để kiểm tra ba cấu hình Aspire và gói publish API từ gốc repo, chạy hai lệnh sau. Script tạo dữ liệu giả tạm thời dưới thư mục Agent để phát hiện khi mã Python, môi trường ảo hoặc cấu hình lọt vào gói .NET.

```powershell
dotnet build apphost.cs -nologo
python -B scripts/pumi-test/check_deployment.py
```

1. Sau khi merge, chọn **Pumi Agent checks → Run workflow** trên `main` và bật `publish_image` nếu cần đẩy image `ghcr.io/<owner>/pumi-agent:<commit-sha>`. Chạy PR hoặc push thông thường chỉ kiểm tra. Workflow không thay đổi lưu lượng API.
2. Chạy image trên mạng riêng, lắng nghe cổng 8000 trong container. Chỉ cho phép API và health probe truy cập, dùng TLS nội bộ giữa các máy. Cho phép Agent gọi Gemini qua HTTPS. Không cấp kết nối PostgreSQL, khóa đăng nhập hoặc biến môi trường của web cho Agent.
3. Cấp ba biến của Agent qua kho bí mật. Kiểm tra liveness và readiness với các cờ API đang tắt. Cấu hình URL và token phía API, thử từng cờ trên staging theo [hướng dẫn Pumi Agent](../../docs/guides/pumi-agent-guide.md). Giữ provider .NET sẵn sàng để quay lại.

Xem [hướng dẫn Pumi Agent](../../docs/guides/pumi-agent-guide.md) để cấu hình TLS, deploy riêng và diễn tập rollback.
