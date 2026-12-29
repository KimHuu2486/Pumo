# Pumo · Trợ lý Pumi

Dự án Nhập môn Công nghệ Phần mềm, CNTN2024, Nhóm 1. Định danh và danh sách thành viên được quản lý tại [project.config.json](project.config.json).

Hệ thống gồm **API `.NET 10` Modular Monolith** (6 module: `Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`), **ứng dụng Web/PWA** (`apps/web` — React 19, TypeScript, Vite 8, Tailwind CSS 4) và **dịch vụ Pumi Agent** (`apps/pumi-agent` — Python 3.12, FastAPI, LangGraph) chia sẻ hợp đồng API nội bộ tại `contracts/pumi-agent/`. Cả môi trường staging và production đều chạy bản API gộp loopback Python Agent (`target: pumi-staging`).

| Đường dẫn                | Vai trò                                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| `apps/web/`              | Giao diện React/PWA (Web Desktop & Web Mobile)                                  |
| `apps/Program.cs`        | Điểm khởi chạy và đăng ký API                                                   |
| `apps/modules/`          | 6 module `Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi` |
| `apps/pumi-agent/`       | Dịch vụ Python FastAPI/LangGraph chạy nội bộ cho Trợ lý Pumi                    |
| `contracts/pumi-agent/`  | Hợp đồng OpenAPI 3.1, fixtures & test dùng chung giữa .NET và Python            |
| `docs/`                  | Báo cáo, AI Log, handbook, kiến trúc, hướng dẫn Pumi và traceability            |
| `scripts/`               | Công cụ kiểm tra, xuất báo cáo và đóng gói                                      |
| `tests/`                 | Kiểm thử API .NET, Playwright E2E và fixture                                    |
| `.github/`               | CI, deploy staging/prod, Issue và PR templates                                  |
| `references/`            | Nguồn đối chiếu cần bảo toàn                                                    |
| `build/`, `submissions/` | Output sinh ra, không phải nội dung nguồn                                       |

## Môi trường vận hành

| Môi trường     | Web & Mod Portal                                          | API (kèm loopback Pumi Agent) | Hạ tầng                                                  |
| -------------- | --------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| **Production** | `https://pumo.uk` · `https://mod.pumo.uk`                 | `https://api.pumo.uk`         | Azure Static Web Apps + Azure Container Apps Consumption |
| **Staging**    | `https://staging.pumo.uk` · `https://mod.staging.pumo.uk` | `https://api-staging.pumo.uk` | Cloudflare Pages + Render                                |

Cần .NET 10 SDK, Aspire CLI 17, Node.js 24, pnpm 12.14.0 và Docker đang chạy. Chạy các lệnh sau từ thư mục gốc.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Aspire khởi động PostgreSQL 18 (hoặc dùng PostgreSQL cloud nếu có `ConnectionStrings__Pumo`), API và web. Mở [giao diện sandbox](http://127.0.0.1:5173/Pumo/) hoặc [kiểm tra API](http://127.0.0.1:3001/health). Gửi email OTP và thông báo sử dụng **Brevo HTTPS API** (cổng 443) khi cấu hình `Notifications__Email__ApiKey` và `Notifications__Email__From`.

Có thể chạy riêng từng thành phần từ thư mục gốc:

```bash
# Frontend: chạy sandbox mà không cần API
pnpm --filter @pumo/web dev

# Backend: chạy ASP.NET Core trong terminal khác
dotnet run --project apps/Pumo.Api.csproj
```

## Biến môi trường

**Chạy local như bình thường chỉ cần `pnpm dev`.** Bạn không cần tạo file `.env`. [AppHost](apphost.cs) cấp chuỗi kết nối, khóa ký JWT, cấu hình migration và địa chỉ proxy cho các tiến trình con. `.env.example` ở gốc là file tham khảo. ASP.NET Core và AppHost đọc các biến dưới đây từ môi trường của tiến trình khi chạy.

### Khi dùng Aspire

| Biến có thể tự đặt trong shell | Mặc định | Khi nào cần đổi                                                                     |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------- |
| `VITE_PUMO_API_MODE`           | `false`  | Đặt `true` khi kết nối API thật thay cho chế độ sandbox cục bộ.                     |
| `PUMO_LAN`                     | `false`  | Đặt `true` khi cho thiết bị khác trong mạng LAN truy cập web hoặc API trên máy bạn. |

Ví dụ bật API mode bằng PowerShell rồi khởi động Aspire.

```powershell
$env:VITE_PUMO_API_MODE = 'true'
pnpm dev
```

Aspire tự truyền `ConnectionStrings__Pumo`, `Identity__SigningKey`, `ASPNETCORE_ENVIRONMENT=Development`, `Database__MigrateOnStartup=true`, `HOST` và `PORT` cho API. Nó cũng truyền `PUMO_API_TARGET` cho Vite. Mỗi module có một migration khởi tạo trong `*.Infrastructure/Migrations`. AppHost dùng volume `pumo-main-postgres18` cho lịch sử migration của sườn.

### Cấu hình email Brevo HTTPS và cơ sở dữ liệu Cloud

Email mã đăng ký và đặt lại mật khẩu có cả HTML và văn bản thuần, gửi từ `Pumo <noreply@pumo.uk>` đã xác thực DKIM và DMARC trên Brevo (đang hoạt động trên cả staging và production). Biến `Notifications__Email__From` cũng áp dụng cho email thông báo.

Email OTP và thông báo sử dụng **Brevo HTTPS Transactional Email API** (cổng 443, tương thích với mọi cloud host chặn cổng SMTP). Lưu cấu hình trên máy phát triển qua `user-secrets`:

```powershell
dotnet user-secrets set "Notifications:Email:ApiKey" "xkeysib-<Brevo API Key>" --project apps/Pumo.Api.csproj
dotnet user-secrets set "Notifications:Email:From" "no-reply@your-domain.example" --project apps/Pumo.Api.csproj
```

Khi dùng PostgreSQL cloud (ví dụ Supabase), có thể đặt `ConnectionStrings:Pumo` dạng key-value hoặc URI `postgresql://...` trong shell hoặc `user-secrets`; lúc đó [AppHost](apphost.cs) tự bỏ qua container PostgreSQL cục bộ.

### Khi chạy từng thành phần riêng

| Biến                                                                    | Thành phần đọc  | Khi nào cần đặt                                                                                                                                                              |
| ----------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ConnectionStrings__Pumo`, `Identity__SigningKey`                       | API             | Đặt cả hai để đăng ký các route nghiệp vụ khi chạy API với PostgreSQL riêng (hỗ trợ cả chuỗi key-value và URI `postgresql://...`). `/health` chạy mặc định.                  |
| `ASPNETCORE_ENVIRONMENT`, `Database__MigrateOnStartup`                  | API             | Đặt `Database__MigrateOnStartup=true` nếu muốn tự động áp dụng EF Core migration lúc khởi động.                                                                              |
| `HOST`, `PORT`                                                          | API             | Đổi địa chỉ lắng nghe, mặc định `127.0.0.1:3001` (Dockerfile dùng `0.0.0.0:8080`).                                                                                           |
| `Cors__AllowedOrigins`                                                  | API             | Thêm origin cho frontend gọi API trực tiếp (ví dụ domain Cloudflare Pages/Vercel). Tách các origin bằng dấu `,` hoặc `;`.                                                    |
| `XePay__WebhookKey`, `XePay__BaseUrl`                                   | API             | Dùng khi tích hợp dịch vụ giả lập XePay trong Development.                                                                                                                   |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl` | API             | Tùy chọn. Bật kết nối ngân hàng thật đa người dùng qua SePay OAuth 2.0 (`/api/v1/sepay/*`) và đăng ký webhook riêng cho từng user (có thể thêm `SePay__TokenEncryptionKey`). |
| `Notifications__Email__ApiKey`, `__From`, `__FromName`, `__BaseUrl`     | API             | Cấu hình gửi email qua Brevo HTTPS API (`https://api.brevo.com/v3/smtp/email`). Mọi tên trong nhóm đều có tiền tố `Notifications__Email__`.                                  |
| `Identity__GoogleClientId`                                              | API             | Tùy chọn. OAuth 2.0 Web Client ID để bật đăng nhập bằng Google (`GET /api/v1/identity/google/config` và `POST /api/v1/identity/google`).                                     |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                  | API             | Tùy chọn. Khóa Gemini API và tên model (ví dụ `gemini-2.5-flash`) để bật nhận diện văn bản bằng Gemini và OCR ảnh hóa đơn (`POST /api/v1/pumi/drafts/receipt`).              |
| `VITE_PUMO_API_MODE`                                                    | Frontend        | Khi chạy Vite riêng, đặt trong shell hoặc `apps/web/.env.local`. Khi chạy Aspire, đặt trong shell vì tiến trình khởi chạy cấp biến này cho Vite.                             |
| `VITE_PUMO_API_BASE_URL`                                                | Frontend        | Đặt trong shell hoặc `apps/web/.env.local` khi client cần gọi API trực tiếp (ví dụ Staging/Production hoặc thiết bị thật). Để trống khi dùng proxy Vite.                     |
| `VITE_BASE_PATH`                                                        | Frontend        | Tùy chọn ghi đè `base` của Vite (mặc định `/Pumo/` cho GitHub Pages/local, đặt `/` khi deploy lên root domain như Cloudflare Pages/Vercel).                                  |
| `PUMO_API_TARGET`                                                       | Vite dev server | Đặt trong shell khi Vite cần proxy tới địa chỉ khác mặc định `http://127.0.0.1:3001`. Aspire tự cấp khi chạy chung.                                                          |

Các biến `VITE_` được đưa vào bundle phía client. Giữ khóa JWT, chuỗi kết nối có mật khẩu, khóa webhook, `SePay__ClientSecret` và `Notifications__Email__ApiKey` ở phía backend. `CI` thuộc cấu hình chạy test. Playwright dùng biến này để quyết định có tái sử dụng dev server đang chạy hay không.

## Tích hợp từng module

Các use case còn `TODO` trả HTTP `501 Not Implemented`. Trong Development, phản hồi có `detail` để nhóm biết hàm nào cần triển khai. Hai route `GET /api/v1/notifications/preferences` và `GET /api/v1/pumi/usage/today` cũng thuộc nhóm này.

Khi hoàn thành use case mà worker phụ thuộc, thêm lại đăng ký `AddHostedService` tại tầng Infrastructure của module tương ứng. Với Identity, khôi phục bootstrap Moderator trong [điểm khởi động API](apps/Program.cs) sau khi use case ghi dữ liệu sẵn sàng. Dịch vụ `apps/xepay/` sẽ được đưa vào khi tích hợp Ledger/XePay.

## Kiểm tra và xuất báo cáo

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:api
pnpm test:python
pnpm test:e2e
pnpm format:check
pnpm docs:check
pnpm report:build
pnpm report:ai
pnpm contributions
pnpm submission:check
pnpm submission:zip
```

Báo cáo HTML mặc định cần Pandoc; thêm `$PWD/.tools/pandoc/bin` vào PATH nếu dùng bản cục bộ. Cả bốn template dùng bìa lấy từ cấu hình, mục lục và số mục tự động; CSS/ảnh được nhúng để đọc offline và có bố cục in A4. Thứ tự file chính và file con lấy từ `index.md`; xem [quy tắc viết tài liệu](docs/guides/documentation-style.md). `pnpm submission:zip` in ba PDF từ HTML bằng Playwright/Chromium đã cài, thay lại thư mục `submissions/templateN/9/` và ZIP tương ứng; dùng `--draft` để thử. Luồng PDF trực tiếp qua Pandoc vẫn cần engine được chỉ định riêng. Kết quả báo cáo nằm trong `build/reports/templateN/`; xem [hướng dẫn đóng gói](docs/guides/submission-guide.md). Công cụ không tự cài dependency. Kiểm tra sẵn sàng nộp sẽ thất bại khi còn placeholder hoặc thiếu minh chứng; đó là trạng thái dự kiến của bản nháp.

Xem [hướng dẫn](docs/guides/README.md), [kiến trúc Pumi Agent](docs/guides/pumi-agent-guide.md), [tham chiếu 6 module](docs/guides/modules-reference.md), [đóng góp](CONTRIBUTING.md) và [kế hoạch](PLAN.md). Nhóm tự viết nội dung học thuật, xác nhận đóng góp và khai báo AI trung thực; scaffold không chứng minh tính hoàn thành của báo cáo.
