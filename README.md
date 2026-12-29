<div align="center">
  <img src="apps/web/public/icons/pumo-icon.svg" alt="Pumo logo" width="84" height="84" />
  <h1>Pumo</h1>
  <p>
    Ứng dụng quản lý tài chính cá nhân đa người dùng, đồng bộ biến động ngân hàng theo thời gian thực qua SePay và tích hợp trợ lý AI Pumi.<br />
    Tách bạch ví nguồn và ví mục đích · Xác nhận trước khi ghi sổ · Hoạt động trên web và điện thoại (PWA)
  </p>
  <p>
    <a href="https://about.pumo.uk">Landing Page</a> ·
    <a href="https://pumo.uk">Ứng dụng</a> ·
    <a href="https://mod.pumo.uk">Mod Portal</a> ·
    <a href="https://staging.pumo.uk">Staging</a> ·
    <a href="https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0">Release v1.4.0</a> ·
    <a href="AGENTS.md">AGENTS.md</a>
  </p>
  <p>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml/badge.svg" alt="Pumi Agent CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml/badge.svg" alt="CodeQL SAST" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml/badge.svg" alt="Docs Check" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=00583B" alt="Latest Release" /></a>
  </p>
</div>

Thay vì gom mọi khoản thu chi vào một số dư duy nhất, Pumo tách rõ **tiền đang nằm ở đâu** (ví nguồn: tiền mặt, ngân hàng, ví điện tử) và **tiền được dành cho việc gì** (ví mục đích: ăn uống, nhà ở, hóa đơn, quỹ tiết kiệm). Nhờ vậy, người dùng luôn biết chính xác mình còn bao nhiêu tiền tự do chưa phân bổ, giao dịch ngân hàng tự động về sổ để đối soát, và trợ lý AI Pumi chỉ hỗ trợ tra cứu hay tạo bản nháp — mọi thay đổi số liệu đều chờ người dùng bấm xác nhận.

![Pumo — Màn hình Tổng quan](docs/assets/ui-overview.png)

## Cách Pumo hoạt động — chi tiết từng luồng

### 1. Tài khoản, xác thực & kiểm duyệt (User và Mod)

- **Đăng ký & khôi phục mật khẩu:** người dùng đăng ký bằng email, nhận mã xác nhận OTP gửi từ `noreply@pumo.uk` qua Brevo HTTPS API, xác thực xong mới kích hoạt tài khoản. Quên mật khẩu cũng đi qua luồng OTP tương tự và thu hồi các phiên cũ sau khi đổi mật khẩu.
- **Đăng nhập linh hoạt:** hỗ trợ email/mật khẩu hoặc đăng nhập Google. Hai cổng **Người dùng** (`pumo.uk`) và **Kiểm duyệt** (`mod.pumo.uk`) tách hoàn toàn phiên đăng nhập (cookie riêng biệt), nên mở song song hai cổng trên cùng trình duyệt không bao giờ lẫn quyền.
- **Kiểm duyệt (Mod Portal):** theo dõi hoạt động tài khoản (đã ẩn thông tin nhạy cảm), gom nhóm các cảnh báo bất thường (đăng nhập sai liên tục, spam OTP, lỗi đồng bộ), và cho phép khóa/mở khóa tài khoản tức thì khi phát hiện rủi ro.

### 2. Mô hình 2 loại ví & vòng đời một đồng tiền

Mọi con số trên Tổng quan, Kế hoạch và Báo cáo đều bám theo một luồng thống nhất:

1. **Tiền vào ví nguồn** (lương, thưởng, chuyển khoản) → làm tăng tổng tài sản thực và cộng vào **Tiền chưa phân bổ**.
2. **Phân bổ sang ví mục đích hoặc quỹ mục tiêu** → tiền vẫn nằm ở ngân hàng/tiền mặt, nhưng phần đó đã được "gắn nhãn" nên không còn nằm trong Tiền chưa phân bổ.
3. **Chi tiêu** → trừ đồng thời ở **ví nguồn** (nơi trả tiền) và **ví mục đích** (khoản chi thuộc ngân sách nào). Tổng tài sản thực giảm đúng bằng số tiền đã chi.
4. **Chuyển tiền giữa hai ví nguồn** (ví dụ rút tiền mặt từ ATM) → ghi nhận thành cặp giao dịch ra/vào liên kết, không làm phồng thu nhập hay chi phí và giữ nguyên tổng tài sản.
5. **Xử lý thiếu hụt phân bổ** → nếu tổng ngân sách chưa chi cộng quỹ mục tiêu lớn hơn tiền thực đang có (ví dụ do sửa/xóa khoản thu), Pumo hiện cảnh báo ngay để người dùng thu hồi bớt ngân sách dư hoặc rút từ mục tiêu về _Chưa phân bổ_.

Toàn bộ thao tác cộng/trừ số dư, phân bổ ngân sách và nhận webhook đều được **tuần tự hóa theo từng người dùng và từng tài khoản ngân hàng**, đảm bảo bấm nhanh liên tiếp hoặc nhận thông báo ngân hàng song song vẫn không bao giờ lệch sổ.

### 3. Đồng bộ ngân hàng thời gian thực (SePay & đối soát)

1. **Liên kết an toàn:** người dùng bấm _Liên kết ngân hàng_, chuyển sang SePay để ủy quyền đọc giao dịch (OAuth 2.0) — Pumo không bao giờ hỏi hay lưu mật khẩu ngân hàng, và chặn hai tài khoản Pumo cùng gắn trùng một số tài khoản ngân hàng.
2. **Nhận biến động tự động:** khi liên kết xong, hệ thống tự đăng ký địa chỉ nhận thông báo (webhook) riêng cho từng người dùng. Mỗi lần phát sinh chuyển khoản, biến động được đẩy về ngay lập tức.
3. **Chống trùng & đưa vào hàng đợi:** các thông báo gửi lặp từ ngân hàng được lọc bỏ tự động. Giao dịch mới cập nhật số dư ví nguồn và nằm gọn ở mục **Chờ phân loại**.
4. **Đối soát một chạm:** người dùng mở mục _Chờ phân loại_ để gán ví mục đích (hoặc khớp thẳng với một kỳ lịch định kỳ đang chờ). Khi muốn ngừng đồng bộ, người dùng có thể ngắt kết nối hoặc lưu trữ ví mà vẫn giữ nguyên toàn bộ lịch sử giao dịch cũ.

### 4. Kế hoạch ngân sách theo kỳ & quỹ mục tiêu

- **Chu kỳ ngân sách:** hỗ trợ chu kỳ theo tháng, theo tuần hoặc khoảng ngày tùy chọn. Người dùng thiết lập quy tắc cấp ngân sách đầu kỳ để không phải chia lại từ đầu mỗi tháng.
- **Theo dõi nhịp độ chi tiêu:** mỗi dòng ngân sách hiển thị mức đã chi, phần còn lại và vạch mốc thời gian hiện tại trong kỳ, giúp nhận ra sớm khoản nào đang tiêu nhanh hơn tiến độ tháng.
- **Lịch sử phân bổ rõ ràng:** mọi lần cấp đầu kỳ, bổ sung thêm hoặc thu hồi về _Chưa phân bổ_ đều được lưu lại thành dòng lịch sử theo thời gian để dễ truy vết.
- **Quỹ mục tiêu tiết kiệm:** tạo mục tiêu riêng (mua sắm lớn, quỹ dự phòng), nạp/rút linh hoạt từ tiền chưa phân bổ, chặn nạp vượt quá số tiền thực đang có và hỗ trợ đóng mục tiêu khi hoàn thành.

### 5. Giao dịch định kỳ & thông báo nhắc việc

- **Lịch cố định & quét trước 7 ngày:** các khoản lặp lại như tiền nhà, internet, học phí được cấu hình chu kỳ và ngày đến hạn. Hệ thống tự quét trước **7 ngày** để sinh các kỳ sắp tới vào danh sách **Chờ xử lý** (và chống sinh trùng khi người dùng sửa ngày hoặc tạm dừng lịch).
- **Xử lý linh hoạt:** trên mỗi kỳ hạn, người dùng có thể chọn **Xác nhận** (tạo giao dịch mới hoặc khớp với giao dịch ngân hàng vừa đồng bộ), **Bỏ qua** kỳ này, hoặc **Tạm dừng** cả lịch.
- **Nhắc việc đa kênh:** chuông thông báo trong ứng dụng và email tự động (từ `noreply@pumo.uk`, có công tắc bật/tắt theo từng loại) gửi nhắc khi có khoản sắp đến hạn/quá hạn, danh mục sắp vượt hạn mức hoặc trạng thái thiếu hụt phân bổ.

### 6. Trợ lý AI Pumi (từ câu nói tự nhiên đến xác nhận ghi sổ)

Người dùng có thể trò chuyện với Pumi ở cả trang riêng lẫn nút chat nhanh trên góc màn hình — bằng câu hỏi tự nhiên, chọn gợi ý nhanh hoặc chụp ảnh hóa đơn.

![Bên trong 1 lượt Pumi: Zero-Trust Agentic Loop](docs/assets/pumo-agentic-loop.png)

Mỗi lượt hỏi đáp đi qua **4 bước an toàn**:

1. **Gom ngữ cảnh đúng người dùng:** hệ thống xác thực phiên đăng nhập hiện tại và chuẩn bị ngữ cảnh tài chính của riêng tài khoản đó.
2. **Tra cứu trong ranh giới hẹp:** dịch vụ AI chạy tách biệt, **không nối trực tiếp vào cơ sở dữ liệu**. Pumi chỉ được chọn trong **15 công cụ cho phép** (xem số dư, dòng tiền, tìm giao dịch, so sánh kỳ, phát hiện chi bất thường, dự báo, kiểm tra ngân sách/mục tiêu/định kỳ, tạo bản nháp) với giới hạn cứng **3 vòng gọi / 8,5 giây mỗi lượt**.
3. **Đối chiếu lại con số thật:** trước khi hiển thị câu trả lời, backend so khớp các con số AI viết ra với dữ liệu thật vừa tra cứu. Nếu có sai lệch, bản nháp bị chặn lại để mô hình tự sửa đúng **1 lần** — con số sai không bao giờ lộ lên màn hình.
4. **Chỉ đề xuất, không tự ý ghi sổ:** với yêu cầu ghi chi tiêu hay điều chỉnh ngân sách, Pumi chỉ tạo **Thẻ bản nháp**. Giao dịch chỉ thật sự được ghi vào sổ khi người dùng kiểm tra và bấm **Xác nhận**.

### 7. Báo cáo thu chi & so sánh kỳ

- **Biểu đồ thu và chi cộng dồn:** đường **Thu** (xanh ngọc) và đường **Chi** (cam đất) chạy theo ngày, đi kèm vạch tổng hạn mức ngân sách và vùng ngày tương lai trong kỳ. Có thể rê chuột hoặc dùng phím mũi tên để xem chi tiết từng ngày.
- **Cơ cấu chi tiêu:** biểu đồ vòng tròn thể hiện tỷ trọng từng ví mục đích trên tổng chi.
- **So sánh khoảng thời gian:** bật chế độ so sánh để đối chiếu tổng thu, tổng chi và chênh lệch giữa hai khoảng ngày tùy chọn.

## Kiến trúc tổng thể & quy trình vận hành

Pumo được xây dựng theo hướng **một khối chia module rõ ràng** (6 phân hệ tách biệt dữ liệu) kết hợp với dịch vụ AI chạy nội bộ ngay trong cùng container. Cách bố trí này giữ ranh giới nghiệp vụ sạch sẽ mà vẫn tiết kiệm chi phí vận hành (chạy gọn trên `0.25 vCPU / 0.5 GiB`) và giảm độ trễ giữa ứng dụng chính với AI.

![Sơ đồ kiến trúc hệ thống Pumo](docs/assets/pumo-architecture.png)

Mọi thay đổi đều đi qua quy trình làm việc có kiểm soát giữa con người, công cụ AI hỗ trợ lập trình và các cổng kiểm tra tự động: tách nhánh riêng cho từng đầu việc, chạy kiểm thử tích hợp/giao diện/bảo mật/tài liệu trước khi gộp vào `main`. Staging và Landing Page tự động cập nhật khi merge `main`, còn Production chỉ triển khai khi con người duyệt phát hành phiên bản mới (`v*`). Lỗi vận hành và hiệu năng được gửi về **Better Stack Telemetry** để cảnh báo sớm.

![Quy trình làm việc Human + AI Agents & DevOps của Pumo](docs/assets/pumo-ai-workflow.png)

## Môi trường đang chạy & cách chạy thử local

| Môi trường       | Địa chỉ                                              | Vai trò                                        |
| ---------------- | ---------------------------------------------------- | ---------------------------------------------- |
| **Landing Page** | [`https://about.pumo.uk`](https://about.pumo.uk)     | Trang giới thiệu sản phẩm tĩnh (Cloudflare)    |
| **Production**   | [`https://pumo.uk`](https://pumo.uk)                 | Ứng dụng chính cho người dùng (Azure)          |
| **Mod Portal**   | [`https://mod.pumo.uk`](https://mod.pumo.uk)         | Cổng kiểm duyệt và giám sát hoạt động          |
| **Staging**      | [`https://staging.pumo.uk`](https://staging.pumo.uk) | Môi trường kiểm thử nội bộ (Cloudflare/Render) |
| **API (Prod)**   | `https://api.pumo.uk`                                | Backend kèm Pumi Agent chạy nội bộ             |

Để chạy trên máy cá nhân (cần .NET 10 SDK, Aspire CLI 17, Node.js 24, pnpm 12.14.0 và Docker đang mở):

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Sau khi khởi động, mở `http://127.0.0.1:5173/Pumo/` (tài khoản mẫu sandbox: `kimhuu@example.com` / `PumoDemo!2026`). Muốn nối giao diện local trực tiếp với API thật qua Aspire, đặt `VITE_PUMO_API_MODE=true` trước khi chạy `pnpm dev`.

<details>
<summary><strong>Chi tiết kỹ thuật: cấu trúc thư mục &amp; tài liệu chuyên sâu</strong></summary>

| Thành phần                                   | Đường dẫn                                                                                                       |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Trang giới thiệu sản phẩm tĩnh (HTML/CSS/JS) | [`apps/landing/`](apps/landing/)                                                                                |
| Ứng dụng web React 19 PWA & SePay callback   | [`apps/web/`](apps/web/) · [`sepay-callback.html`](apps/web/public/sepay-callback.html)                         |
| Backend .NET 10 (6 module & khóa đồng thời)  | [`apps/Program.cs`](apps/Program.cs) · [`apps/modules/`](apps/modules/) · [`apps/Startup/`](apps/Startup/)      |
| Dịch vụ AI Python LangGraph & hợp đồng API   | [`apps/pumi-agent/`](apps/pumi-agent/) · [`contracts/`](apps/pumi-agent/contracts/)                             |
| Điều phối local (Aspire) & Dockerfile gộp    | [`apphost.cs`](apphost.cs) · [`Dockerfile`](Dockerfile)                                                         |
| Quy trình CI/CD, luật AI & tài liệu kỹ thuật | [`.github/workflows/`](.github/workflows/) · [`AGENTS.md`](AGENTS.md) · [`docs/guides/`](docs/guides/README.md) |
| Đề bài, mẫu báo cáo & tài liệu khóa trước    | [`archive/course-references`](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references)     |

</details>

<details>
<summary><strong>Biến môi trường cấu hình</strong></summary>

`.env.example` ở thư mục gốc là danh sách tham khảo. Khi chạy backend độc lập (`dotnet run --project apps/Pumo.Api.csproj`), cần cung cấp tối thiểu `ConnectionStrings__Pumo` và `Identity__SigningKey`.

| Biến                                                                                                                                      | Thành phần  | Vai trò                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `ConnectionStrings__Pumo`, `Identity__SigningKey`                                                                                         | API         | Kết nối PostgreSQL 18 và khóa ký JWT.                                                     |
| `Pumi__Agent__Loop`, `Pumi__Agent__Narrate`, `Pumi__Forecast`, `Pumi__ForecastNotices`, `Pumi__Planning`, `Pumi__Streak`, `Pumi__Visuals` | API         | Các cờ bật/tắt tính năng của trợ lý Pumi (bật đầy đủ trên Staging & Production `v1.4.0`). |
| `PUMI_COLOCATED`                                                                                                                          | Container   | Công tắc tắt nhanh tiến trình AI nội bộ khi cần cô lập sự cố (mặc định `true`).           |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                                                                                    | Agent / API | Khóa API và model Gemini cho hội thoại và đọc hóa đơn.                                    |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl`                                                                   | API         | Thông tin OAuth 2.0 và webhook đồng bộ ngân hàng SePay.                                   |
| `Notifications__Email__ApiKey`, `__From`, `__FromName`, `__BaseUrl`                                                                       | API         | Gửi email OTP và thông báo qua Brevo HTTPS API (`Pumo <noreply@pumo.uk>`).                |
| `Identity__GoogleClientId`                                                                                                                | API         | Client ID cho đăng nhập Google.                                                           |
| `VITE_PUMO_API_MODE`, `VITE_PUMO_API_BASE_URL`, `VITE_BASE_PATH`                                                                          | Frontend    | Cấu hình build cho trình duyệt (chỉ tiền tố `VITE_` được đưa vào bundle client).          |

</details>

<details>
<summary><strong>Lệnh kiểm thử &amp; xuất báo cáo môn học</strong></summary>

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

Báo cáo HTML cần Pandoc (thêm `$PWD/.tools/pandoc/bin` vào `PATH` nếu dùng bản cục bộ). Xem thêm [hướng dẫn đóng gói](docs/guides/submission-guide.md) và [quy ước đóng góp](CONTRIBUTING.md).

</details>
