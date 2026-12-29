# Kế hoạch tách Pumi Agent sang FastAPI và LangGraph

**Trạng thái dự thảo để review · Mốc khảo sát `6e46641` · Phạm vi U501–U506**

Mục tiêu phát hành đầu tiên là chuyển toàn bộ lời gọi Gemini của Pumi sang tiến trình Python triển khai độc lập. Người dùng tiếp tục dùng cùng giao diện, cùng API, cùng nháp và hạn mức. Một nháp tạo trước lúc chuyển phải xác nhận được sau lúc chuyển và ngược lại. Khi Python ngừng hoạt động, người dùng vẫn xem, sửa trên UI, xác nhận hoặc hủy nháp đã có.

Kế hoạch này chưa thay đổi mã chạy, hạ tầng hay đặc tả đã duyệt. Nhánh local khi khảo sát chậm 18 commit so với `origin/main` đã lưu. Trước PR đầu, chọn SHA tích hợp và chạy lại đường cơ sở, gồm ca “tháng này” kết thúc hôm nay đã có ở nhánh remote.

## 1. Phạm vi và thứ tự

| Mốc | Bàn giao                                                  | Điều kiện chuyển tiếp                                        |
| --- | --------------------------------------------------------- | ------------------------------------------------------------ |
| M0  | Bộ ca đối chiếu, hợp đồng nội bộ v1, quyết định kiến trúc | Chốt hành vi hiện tại và xử lý khác biệt giữa đặc tả và code |
| M1  | Server Python, ba luồng LangGraph, Docker và Aspire       | Chạy độc lập với Gemini giả lập, hợp đồng hai phía khớp      |
| M2  | Adapter .NET chuyển từng luồng qua Python                 | Tất cả U501–U506 chạy qua API cũ, kiểm thử PostgreSQL thật   |
| M3  | Đo Gemini thật, phát hành theo nhóm, diễn tập phục hồi    | Đạt tiêu chí mục 6 và 7 trước khi chuyển 100%                |
| M4  | Mở rộng Agent với tool, hội thoại, SSE                    | Bản phát hành riêng sau khi M3 ổn định                       |

**Quyết định chính.** Giữ nguyên `PumiAssistantService`, `DraftWorkflow` và các handler nghiệp vụ trong lần chuyển đầu. Thay adapter ở ba interface AI. Chưa cần thay database, UI, cơ chế khóa hay cách tính quota. Tránh gọi ngược vào API đang giữ khóa và tránh ghi hai lần khi thử hai nhà cung cấp.

[Đặc tả NFR](../template1-analysis/03-requirements-overview/03-non-functional-requirements.md) mục dòng 62 đang yêu cầu Gemini chạy trực tiếp trong .NET. PR kiến trúc phải ghi nhận và trình duyệt thay đổi ràng buộc này trước khi đưa bản mới vào sử dụng. Giữ nguyên yêu cầu kết quả trong 5 giây, quyền truy cập và hạn mức. Cập nhật sơ đồ triển khai, trình tự U501–U506, kế hoạch test và ma trận truy vết cùng bản phát hành.

## 2. Ranh giới hệ thống

```mermaid
sequenceDiagram
    participant W as React
    participant A as Pumo API
    participant P as FastAPI + LangGraph
    participant G as Gemini
    participant D as PostgreSQL
    W->>A: API Pumi hiện có + requestId
    A->>D: Xác thực chủ sở hữu, kiểm tra kết quả cũ và quota
    alt Đã có kết quả
        A-->>W: Trả lại kết quả theo nghiệp vụ hiện tại
    else Cần nhận diện
        A->>P: Thao tác v1 + dữ liệu tối thiểu + deadline
        P->>G: Một yêu cầu có schema
        G-->>P: Kết quả nhận diện
        P-->>A: DTO hoặc mã lỗi đã phân loại
        A->>A: Phân giải ví, ngày, quy tắc và số liệu
        A->>D: Giao dịch ngắn, kiểm tra lại và lưu một lần
        A-->>W: Response hiện hành
    end
    W->>A: Xác nhận nháp nếu người dùng đồng ý
    A->>D: Ghi Ledger, Planning và trạng thái nháp nguyên tử
```

- **Web → .NET** giữ URL, phương thức, JSON, mã lỗi, thông báo tiếng Việt, vai trò User, `RequestOwner.GetId`, rate limit `pumi-ai` và hành vi giao diện. Không thêm khóa hay địa chỉ Agent vào web.
- **.NET → Python** chỉ gửi dữ liệu mà adapter cũ cần. Không chuyển token đăng nhập, danh sách toàn bộ ví, số dư, lịch sử hay ID tài khoản. Dùng mạng riêng, xác thực dịch vụ, TLS khi đi qua mạng giữa các máy. Tách khóa Gemini khỏi thông tin xác thực dịch vụ.
- **Python → Gemini** dùng cùng model, prompt, schema, nhiệt độ và quy tắc chuẩn hóa ở lần đối chiếu đầu. Không thay đồng thời model và hạ tầng. Không lưu ảnh, prompt, dữ liệu tài chính hoặc phản hồi thô vào log, trace, checkpoint hay hàng đợi.
- **.NET → dữ liệu** tiếp tục là đường duy nhất cho nghiệp vụ. Giữ kiểm tra trước nhận diện, semaphore theo người dùng trong tiến trình, kiểm tra lại dưới khóa chủ sở hữu khi ghi. Không giữ transaction hay PostgreSQL advisory lock lúc chờ AI. Đo thời gian chờ semaphore. Kiểm tra đồng thời trên hai instance API vì semaphore không dùng chung giữa các tiến trình.

### Ba điểm tích hợp

Nguồn đối chiếu gồm [GeminiRecognizer](../../apps/modules/Pumi/Pumi.Infrastructure/GeminiRecognizer.cs), [DTO AI](../../apps/modules/Pumi/Pumi.Application/PumiAssistantContracts.cs), [đăng ký DI](../../apps/modules/Pumi/Pumi.Infrastructure/PumiInfrastructure.cs) và [API công khai](../../apps/modules/Pumi/Pumi.API/PumiEndpoints.cs).

| Cổng .NET                                  | POST nội bộ đề xuất              | Dữ liệu và kết quả                                                                                                                                             |
| ------------------------------------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IPumiAssistantAi.InterpretAsync`          | `/internal/v1/interpret`         | JSON gồm text, today, sourceWalletNames, purposeWalletNames, goalNames đã lọc. Trả đủ 12 trường của PumiAiIntentResult, kể cả hai khoảng ngày và clarifyReason |
| `IPumiTextRecognizer.RecognizeAsync`       | `/internal/v1/recognize/text`    | JSON gồm text. Trả amountVnd và isExpense có thể null. .NET vẫn phân tích ngày và ghi chú của đường này                                                        |
| `IReceiptRecognizer.RecognizeReceiptAsync` | `/internal/v1/recognize/receipt` | Body nhị phân PNG/JPEG với Content-Type tương ứng. Trả số tiền, chiều thu chi, ngày, merchant hoặc lý do từ chối. API web vẫn nhận JSON cũ                     |

Dùng `apps/pumi-agent/contracts/v1/` trong monorepo cho OpenAPI, ví dụ request/response và fixture lỗi đã ẩn danh. Gửi trace ID, mã thao tác và thời hạn còn lại qua header. `requestId` nghiệp vụ do .NET quản lý. Quy ước JSON camelCase, ngày ISO, VND nguyên, phân biệt null với 0 và false. Kiểm tra biên `InputRules.MaxVnd`, ghi chú 200, gợi ý tên 120, lý do 300 ký tự. Giữ hành vi các dạng ngày đầu vào của model, cả ngày không hợp lệ. Không để Pydantic tự đổi chuỗi sai định dạng thành số tiền hợp lệ.

Ví dụ kết quả `interpret` cho “Chi 50k ăn trưa” dùng làm fixture, không phải response trả về trình duyệt.

```json
{
  "intent": "transaction",
  "amountVnd": 50000,
  "isExpense": true,
  "occurredDate": null,
  "note": "ăn trưa",
  "sourceWalletHint": null,
  "purposeOrGoalHint": null,
  "firstFrom": null,
  "firstTo": null,
  "secondFrom": null,
  "secondTo": null,
  "clarifyReason": null
}
```

### LangGraph và cách xử lý lỗi

Biên dịch graph khi khởi động. State riêng từng request gồm operation, input, deadline, kết quả có kiểu và mã lỗi. Chọn nhánh bằng endpoint, không dùng thêm một lượt Gemini để định tuyến.

```text
START → kiểm tra đầu vào → chọn interpret | text | receipt
      → gọi Gemini một lần → chuẩn hóa → kiểm tra schema → END
```

| Tình huống                                                                                          | Xử lý Python → .NET                                                                                                                  | Ảnh hưởng quota                                             |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Thành công hoặc cần làm rõ                                                                          | 200 + DTO, C# quyết định intent cuối và dựng payload                                                                                 | Theo bản ghi đã lưu                                         |
| Nhiều hóa đơn, ảnh không đọc được                                                                   | 422 + mã riêng MULTIPLE_RECEIPTS hoặc UNREADABLE_RECEIPT, ánh xạ đúng DraftRuleException và thông báo hiện tại                       | Lưu phản hồi từ chối theo luồng cũ, gửi lại không tính thêm |
| Lỗi hợp đồng, 422 mặc định của FastAPI, JSON model hỏng, mất kết nối, quá hạn, lỗi xác thực dịch vụ | Không coi là từ chối nghiệp vụ. Adapter chuyển thành lỗi kỹ thuật theo filter hiện tại, thông thường 502. Không lộ nội dung upstream | Không thêm bản ghi tính lượt                                |
| Người dùng ngắt kết nối                                                                             | Truyền cancellation, ngừng công việc còn có thể hủy. Nếu đã commit, lần gửi lại đọc kết quả cũ                                       | Không tính trùng                                            |
| Cấu hình local không có OCR                                                                         | Giữ CanRecognizeReceipts và phản hồi 503 của .NET                                                                                    | Không tính                                                  |

Không tự thử lại POST hay đổi provider giữa yêu cầu sau khi đã gửi dữ liệu. Đặt tổng thời hạn theo ngân sách 5 giây từ trình duyệt, trừ chi phí mạng, chờ khóa, DB và render đo được. Timeout sớm vẫn là ca không đạt. Cấu hình HTTP hiện tại 20 giây không chứng minh đạt NFR. Tắt retry chồng giữa SDK Python, HTTP client và proxy.

## 3. Ma trận bảo toàn chức năng

Mọi đường dẫn trong bảng có tiền tố `/api/v1/pumi`. Chạy cùng bộ fixture qua adapter cũ và mới với cùng đồng hồ, tài khoản thử và trạng thái DB khởi tạo độc lập. Cố định đầu ra Gemini ở lớp HTTP để so sánh được cả hai bộ parser.

| ID   | Điểm vào                                                                  | Điều phải chứng minh                                                                                                                                                                                |
| ---- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U501 | POST /drafts/receipt                                                      | PNG/JPEG đến 5.242.880 byte, kiểm tra chữ ký, sai định dạng 400, quá cỡ 413 trong phạm vi filter, thiếu OCR 503. Giữ trần HTTP 7.100.000 byte. Ảnh mờ, nhiều hóa đơn, thiếu trường, hạn nháp 24 giờ |
| U502 | POST /drafts/text và POST /assistant/query                                | Cả hai đường ghi nháp. Thu, chi, 50k, ngày, ghi chú, tên trùng, ví không đủ điều kiện, mục tiêu trùng tên, chuyển nội bộ, câu phi tài chính. Không tự ghi sổ                                        |
| U503 | POST /assistant/query                                                     | Số dư chưa xác định khác 0, ví cần đối soát, lọc kết hợp, ví lưu trữ trong báo cáo lịch sử, ngày tương lai, năm nhuận, ngày rõ trong câu ưu tiên hơn AI                                             |
| U504 | POST /assistant/query và POST /assistant/compare                          | Hai kỳ, chiều tăng giảm, mẫu số 0, loại chuyển nội bộ. So sánh từ form vẫn chạy khi Python tắt và giữ quota cũ                                                                                      |
| U505 | POST /assistant/query                                                     | Không có kỳ mở, kỳ đóng, trùng nhiều kỳ, vượt nguồn có thể cấp, bảo vệ tiền mục tiêu. Giữ PumiSuggestionPayload và màn Phân bổ                                                                      |
| U506 | Camera, chọn ảnh, xem trước, gửi U501                                     | Từ chối quyền, đóng camera, chụp lại, chỉ gửi ảnh đã chọn, không phát sinh thêm lượt                                                                                                                |
| D1   | GET /drafts/{id}, POST /drafts/{id}/cancel, PUT /drafts/{id}/confirmation | Đọc nháp cũ, chỉnh chi tiết, ví đã lưu trữ, hủy, hết hạn, xác nhận lặp và xung đột. Lỗi Planning phải rollback Ledger. Áp dụng hạn mức giao dịch thủ công riêng                                     |
| Q1   | GET /usage/today và mọi POST nhận diện                                    | 15 lượt/người/ngày theo Asia/Ho_Chi_Minh, reset lúc 00:00, lưu kết quả qua nửa đêm, 12 lượt/phút theo cấu hình hiện hành, hai tài khoản độc lập, hết lượt vẫn xử lý nháp                            |
| Q2   | Gửi lại và đồng thời                                                      | Cùng ID cùng nội dung trả kết quả cũ, đổi nội dung bị từ chối. Hai request tranh lượt thứ 15, hai API instance, hủy khi chờ khóa, retry sau mất phản hồi và đổi provider. Không ghi trùng           |
| A1   | Mọi endpoint                                                              | Giữ phân quyền và cách ly tài khoản, kiểm tra số liệu bằng DB. Model trả sai ví, số tiền ngoài biên hoặc lời giải thích sai không được ghi đè dữ kiện backend                                       |

Đối chiếu cả status, message, loại payload, danh sách ứng viên, số dư, số hàng trước/sau trong drafts, interactions, Ledger và Planning. Chỉ chuẩn hóa ID sinh mới và timestamp ngoài nghiệp vụ. Không bỏ qua ngày nghiệp vụ, hạn nháp, liên kết giao dịch hoặc giá trị null. Ghi rõ nếu baseline khác NFR, tách quyết định sửa nghiệp vụ thành PR riêng.

## 4. Các PR theo thứ tự phụ thuộc

Ước lượng cho một lập trình viên quen repo, có sẵn môi trường PostgreSQL, Docker và quyền dùng Gemini thử nghiệm. Mỗi PR có thể chia nhỏ theo từng dòng công việc. Mốc M0–M3 khoảng **15–24 ngày công**, chưa gồm thời gian chờ phê duyệt, quan sát bản phát hành và sửa lỗi nền phát hiện thêm.

| PR                                    | Phụ thuộc | Ngày | Việc cần làm và bằng chứng nghiệm thu                                                                                                                                                                                          |
| ------------------------------------- | --------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 01 · Baseline                         | —         |  1–2 | Chốt SHA, lưu kết quả mục 5, bổ sung fixture thiếu ở tests/api, chụp hợp đồng công khai và dữ liệu trước/sau cho ma trận. Chạy PostgreSQL thật, không chấp nhận skip                                                           |
| 02 · Hợp đồng và quyết định kiến trúc | 01        |    1 | Thêm apps/pumi-agent/contracts/v1, bảng mã lỗi, ví dụ, tài liệu kiến trúc và đề xuất sửa NFR. Đọc được cùng fixture bằng C# và Python                                                                                          |
| 03 · Server                           | 02        |  1–2 | Tạo apps/pumi-agent, pyproject.toml, uv.lock, FastAPI, cấu hình, xác thực nội bộ, /health/live và /health/ready. Test thiếu cấu hình, từ chối client không hợp lệ. Health không gọi Gemini                                     |
| 04 · Đồ thị văn bản                   | 03        |  2–3 | Tách prompts, providers/gemini.py, graph và schema interpret, text. Chạy fixture tiếng Việt và trường hợp lỗi. Đếm đúng một lần gọi model mỗi thao tác nhận diện hợp lệ                                                        |
| 05 · OCR                              | 04        |  1–2 | Thêm nhánh receipt, chặn quá kích thước khi đọc stream, kiểm tra MIME và chữ ký lần hai. Đối chiếu ảnh tổng hợp hợp lệ, ảnh mờ, đa hóa đơn, số tiền không hợp lệ và thiếu ngày                                                 |
| 06 · Adapter .NET                     | 04, 05    |  2–3 | Thêm PythonAgentClient và options trong Pumi.Infrastructure, ánh xạ ba interface, đăng ký DI từng thao tác, deadline, cancellation và mã lỗi. Test với HTTP giả, test tắt cờ và chạy local không khóa Gemini                   |
| 07 · Dev và deploy                    | 03, 06    |  1–2 | Dockerfile riêng, apphost.cs, .env.example, cấu hình mạng, CI. Thêm `pumi-agent/**` vào DefaultItemExcludes của apps/Pumo.Api.csproj. Kiểm tra gói publish .NET không kèm Python, .venv hay secrets. Tắt Agent vẫn chạy API cũ |
| 08 · Kiểm thử chéo                    | 07        |  2–3 | Chạy API thật → Python thật → Gemini giả lập với PostgreSQL, Playwright và từng cấu hình provider. Kiểm tra chuyển phiên bản giữa tạo nháp và xác nhận, mất phản hồi sau commit, quota cạnh tranh, Python dừng giữa chừng      |
| 09 · Đánh giá thực tế                 | 08        |  2–3 | Chạy Gemini thật trên dữ liệu thử, so sánh chất lượng và độ trễ từng đường. Lưu báo cáo đã loại dữ liệu riêng tư, dashboard, cảnh báo và hướng dẫn xử lý sự cố                                                                 |
| 10 · Phát hành                        | 09        |  2–3 | Diễn tập rollback trên staging, mở theo nhóm, cập nhật hướng dẫn chạy, tài liệu U501–U506, sơ đồ, RTM và ghi nhận quyết định triển khai. Chỉ tăng lưu lượng khi đạt mục 6                                                      |

### Tổ chức mã và cấu hình dự kiến

```text
apps/pumi-agent/
  pyproject.toml, uv.lock, Dockerfile
  src/pumi/
    main.py, settings.py
    api/           # endpoints, xác thực, health
    graphs/        # state và các nhánh LangGraph
    providers/     # Gemini, deadline và chuẩn hóa lỗi
    prompts/       # prompt có phiên bản
    schemas/       # DTO Pydantic
  tests/           # unit, contract, integration
  evals/           # câu hỏi và ảnh tổng hợp có đáp án
apps/pumi-agent/contracts/v1/
apps/modules/Pumi/Pumi.Infrastructure/
  PythonAgentClient.cs, PumiAgentOptions.cs
```

Dùng Python 3.12, FastAPI, LangGraph, Pydantic, HTTPX hoặc SDK Gemini có hỗ trợ bất đồng bộ, pytest và Ruff. Chốt phiên bản tương thích bằng uv.lock ở PR 03. Hàm Python dùng snake_case, alias giao tiếp camelCase. Không đặt logic tính ngân sách trong prompt. Mỗi lần thay prompt ghi phiên bản vào trace để truy nguyên kết quả.

| Biến đề xuất                                                    | Mặc định và quy tắc                                                                                                   |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Pumi__Agent__Interpret, Pumi__Agent__Text, Pumi__Agent__Receipt | false cho từng biến. false dùng đăng ký hiện hữu theo GeminiKey, true chọn Python cho đúng interface đó               |
| Pumi__Agent__BaseUrl                                            | Địa chỉ nội bộ do Aspire hoặc môi trường deploy cung cấp. Không công khai cổng ra Internet                            |
| Pumi__Agent__ServiceToken và PUMI_SERVICE_TOKEN                 | Secret của hai đầu nếu dùng bearer nội bộ, cấp qua secret store, hỗ trợ xoay vòng. Không đưa vào repo                 |
| PUMI_GEMINI_KEY, PUMI_GEMINI_MODEL                              | Cấp cho Python. Giữ cấu hình Gemini .NET trong cửa sổ rollback và kiểm tra khả năng quay lại trước khi tăng lưu lượng |

Giữ lựa chọn provider nhất quán trong suốt một request. Khi mở theo nhóm, dùng cùng cấu hình trên các replica hoặc nhóm deployment riêng định tuyến ổn định theo tài khoản. Nếu cấu hình đọc lúc khởi động, chuyển bằng rolling deployment. Không giả định biến môi trường tự cập nhật trong tiến trình.

## 5. Kiểm thử và lệnh thực hiện

Chạy từ gốc repo. Xem [hướng dẫn Pumi](pumi-testing-guide.md), [test nghiệp vụ](../../tests/api/PumiUseCasesTests.cs), [test API web](../../tests/e2e-api/pumi-assistant.spec.ts). Dùng PostgreSQL thử nghiệm cô lập, không trỏ vào DB đang sử dụng. Đặt PUMO_TEST_POSTGRES qua môi trường CI hoặc secret cục bộ. Kiểm tra điều kiện của Playwright và bật chế độ API theo hướng dẫn.

```powershell
git rev-parse HEAD
dotnet build Pumo.slnx
if (-not $env:PUMO_TEST_POSTGRES) { throw 'Thiếu PostgreSQL thử nghiệm' }
dotnet test tests/api/Pumo.Api.Tests.csproj --filter "FullyQualifiedName~Pumi|FullyQualifiedName~DraftWorkflow" --logger "console;verbosity=normal"
dotnet test tests/api/Pumo.Api.Tests.csproj
pnpm exec vitest run apps/web/src/features/pumi apps/web/src/app/domain/phase2-pumi.test.ts
pnpm exec playwright test --config playwright.config.ts tests/e2e/phase2-pumi.spec.ts tests/e2e/pumi-panel.spec.ts tests/e2e/pumi-launcher.spec.ts tests/e2e/pumi-chat-polish.spec.ts
pnpm exec playwright test --config playwright.api.config.ts tests/e2e-api/pumi-assistant.spec.ts
pnpm docs:check
```

Sau PR 03, chạy thêm trong `apps/pumi-agent` với cấu hình thử. CI nên dùng model giả cố định. Chạy đánh giá Gemini thật trên môi trường riêng có giới hạn chi phí, không gọi model thật cho mọi PR.

```powershell
uv sync --frozen
uv run ruff check .
uv run ruff format --check .
uv run pytest -q
uv run uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000
```

Ma trận CI tối thiểu gồm local không key, .NET Gemini giả, Python Gemini giả, và chế độ hỗn hợp khi chuyển từng interface. Cả sandbox và `playwright.api.config.ts` đều chưa chứng minh toàn tuyến vì cấu hình API chạy `scripts/mock-api/server.mjs`. PR 08 cần tạo `playwright.pumi-live.config.ts` dùng React ở chế độ API, trỏ Vite đến .NET thật kết nối PostgreSQL thử nghiệm và Agent Python. Chỉ giả lập Gemini ở vòng CI. Chạy `pnpm exec playwright test --config playwright.pumi-live.config.ts` với dữ liệu seed riêng và kiểm tra trace có span của cả hai server cho ba thao tác AI. Bổ sung bài test camera trên thiết bị có quyền camera, mất quyền và chụp lại. Lưu báo cáo theo SHA, phiên bản prompt, model, provider và loại request.

## 6. Điều kiện mở lưu lượng

- [ ] Không có ca thất bại hoặc bị bỏ qua trong ma trận U501–U506, D1, Q1–Q2 và A1. Chạy cả PostgreSQL thật. Các fixture cố định phải khớp hợp đồng công khai và kết quả nghiệp vụ 100%.
- [ ] Dùng bộ đánh giá riêng cho Gemini thật, gồm câu tiếng Việt có dấu, thiếu dấu, số viết tắt, mơ hồ, ảnh tổng hợp và cố ý trả sai thông tin. So sánh với cùng model ở .NET. Không chấp nhận nhầm chủ, nhầm chiều thu chi, tự ghi sổ, sai số liệu hiển thị, trùng giao dịch hay vượt hạn mức. Nếu chưa đủ dữ kiện phải làm rõ theo hành vi cũ.
- [ ] Tối thiểu 20 lượt hợp lệ mỗi nhóm interpret, text và OCR trên mỗi provider cho vòng đầu, phân bổ tài khoản thử để tuân thủ hạn mức. Tăng mẫu trước khi mở rộng nếu kết quả dao động hoặc sát ngưỡng. Ghi tải đồng thời, mạng, kích thước ảnh, cold start, P50/P95, tỷ lệ lỗi và chi phí mỗi lượt.
- [ ] Ít nhất 95% yêu cầu hợp lệ hiển thị nháp hoặc câu trả lời trong 5 giây tính từ thao tác gửi. Lỗi và timeout nằm trong mẫu số, tiến trình SSE không tính là kết quả. Nếu cả hai bản đều trượt, giữ nguyên bản đang chạy và xử lý hiệu năng trước khi chuyển.
- [ ] Trace nối web, API, Agent và Gemini. Đo riêng thời gian chờ semaphore, DB, HTTP, model, render, tỷ lệ lỗi theo mã, số lần gọi model và lượt tính quota. Không dùng requestId làm nhãn metric có số giá trị lớn. Kiểm tra log không chứa ảnh, câu hỏi, tên ví hoặc khóa.
- [ ] Chứng minh API cũ không cần Python lúc tắt cờ, xử lý nháp không phụ thuộc Agent lúc bật cờ, và đã thực hiện thành công cả hai chiều chuyển nhà cung cấp.

## 7. Phát hành và phục hồi

1. Deploy Python riêng với cả ba cờ tắt. Kiểm tra readiness, kết nối nội bộ, xác thực, model và hợp đồng v1 bằng dữ liệu thử. Không nhân đôi request người dùng để so sánh.
2. Trên staging chuyển lần lượt text → interpret → receipt. Sau mỗi bước chạy lại toàn bộ ma trận và tắt cờ thử. Xác nhận UI chat thực sự đi qua interpret, không chỉ kiểm tra endpoint text.
3. Đề xuất mở nội bộ → 5% → 25% → 100% với nhóm ổn định. Mỗi mức quan sát ít nhất một chu kỳ qua 00:00 Việt Nam và đủ mẫu mục 6. Lưu lượng thấp thì kéo dài quan sát hoặc bổ sung lượt thử riêng. Mốc này là thời gian lịch ngoài ước lượng ngày công.
4. Dừng ngay khi có sai dữ liệu, sai chủ, ghi trùng, tính lượt sai hoặc lộ nội dung. Dừng tăng tỷ lệ nếu trượt NFR, tỷ lệ lỗi tăng so với baseline hoặc thiếu bằng chứng test. Khoanh vùng theo thao tác, phiên bản và trace.
5. Tắt cờ bị ảnh hưởng hoặc cả ba, chuyển về deployment .NET đã kiểm chứng. Cho request đang chạy hoàn tất trong deadline, kiểm tra trạng thái đã lưu trước khi gửi lại cùng requestId. Không xóa nháp, reset quota, chạy lại lệnh ghi hay rollback database. Nếu nghi ngờ sai sổ, ngừng luồng xác nhận liên quan và đối soát trước khi mở lại.
6. Sau rollback, thử truy vấn, tạo nháp, xem usage, xác nhận một nháp tạo từ Python trên tài khoản thử và kiểm tra chỉ có một giao dịch. Ghi nhật ký quyết định, nguyên nhân, hành động sửa và chạy lại mục 6.
7. Khi ổn định qua cửa sổ rollback đã thống nhất, gỡ khóa Gemini khỏi deployment .NET đang phục vụ và kiểm tra phương án redeploy bản cũ với secret được cấp lại. Giữ local heuristic. Xóa adapter cũ bằng PR riêng sau khi đã có bản Python ổn định để rollback.

## 8. M4 — Mở rộng sau khi đã giữ đủ chức năng

Các hạng mục sau không nằm trong 15–24 ngày công. Mỗi hạng mục dùng cờ riêng và phải chạy lại ma trận cũ.

| Thứ tự | Thay đổi                                                               | Điều kiện an toàn và nghiệm thu                                                                                                                                                                                         |
| ------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1      | FastAPI gọi REST tool nội bộ .NET cho ví, báo cáo, ngân sách, mục tiêu | Chỉ đọc, phạm vi tài khoản do API gắn với từng lượt, không cho model chọn userId. Các endpoint tool không gọi lại QueryAsync, không tái lấy semaphore của lượt cha. Bổ sung contract Recurring trước khi đọc kỳ sắp tới |
| 2      | LangGraph lập kế hoạch nhiều bước                                      | Bắt đầu với một lần lập kế hoạch, danh sách tool cho phép, giới hạn số bước, thời gian và token. .NET kiểm tra kế hoạch và tính số liệu. Không mở quyền ghi Ledger hoặc Planning                                        |
| 3      | Conversation Memory                                                    | Tạo schema pumi_agent và role riêng sau khi chốt thời hạn lưu, xóa và cách ly theo chủ. Lưu ngữ cảnh có cấu trúc, truy vấn lại số dư. Không nhân đôi nguồn sự thật của drafts và interactions                           |
| 4      | SSE Python → .NET → React                                              | Endpoint mới song song API cũ, sự kiện tiến trình và payload có kiểu. Test proxy buffering, ngắt mạng, reconnect và gửi lại không phát sinh thêm lượt                                                                   |
| 5      | Đề xuất nhiều nháp                                                     | Thiết kế một lượt cha và nhiều nháp con, unique theo lượt và thứ tự, UI xác nhận từng khoản. Di chuyển dữ liệu tương thích ngược. Quota AI theo lượt, quota giao dịch theo từng giao dịch xác nhận                      |

**Hoàn thành việc tách server ở M3** khi cả ba thao tác AI chạy trên Python cho 100% lưu lượng mục tiêu, API và dữ liệu cũ tương thích, điều kiện mục 6 đạt và có bằng chứng diễn tập rollback. M4 là phát triển sản phẩm độc lập.
