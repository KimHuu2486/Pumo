# Kế hoạch kiểm thử (Test plan)

Kế hoạch áp dụng cho bản Pumo trên nhánh `main`, gồm ứng dụng web `apps/web`, API ASP.NET Core trên .NET 10 và cơ sở dữ liệu PostgreSQL 18. Mã yêu cầu và Use case lấy theo tài liệu Phân tích yêu cầu (Template 1) của nhóm.

## Mục tiêu kiểm thử

- Xác minh toàn bộ 45 Use case (`U101`–`U506`) và 46 yêu cầu chức năng (`FR-1-01`–`FR-5-08`) qua danh mục 128 test case hệ thống (`TC-001`–`TC-128`; toàn bộ 45 Use case và 46 yêu cầu chức năng đều đã cài đặt trên API backend `.NET 10`, PostgreSQL 18 và Web): số dư ví thủ công không âm, giao dịch liên module được ghi hoặc hủy cùng nhau, đối soát ví liên kết SePay, hạn mức lượt Pumi và tách biệt dữ liệu nhạy cảm trên Mod Portal.
- Kiểm chứng các yêu cầu phi chức năng NFR-01 đến NFR-07, trọng tâm là bảo mật, thời gian phản hồi (3 giây, 2 giây, 5 giây), số thao tác ghi một khoản chi, toàn vẹn dữ liệu và hạn mức sử dụng.
- Phát hiện sớm lỗi hồi quy và lệch hợp đồng API bằng các bộ test tự động chạy trên GitHub Actions cho mỗi pull request vào `main`.
- Ghi nhận kết quả thực tế của các test case đặc tả trên hệ thống chạy thật làm minh chứng cho [mục đặc tả test case](03-test-cases/02-test-case-specifications.md).

## Đối tượng và phạm vi kiểm thử

### Tài liệu và kiến trúc

| Đối tượng                          | Cách kiểm tra                                                                                                                           | Công cụ                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Đặc tả yêu cầu (FR, Use case, NFR) | Mỗi test case ghi Use case liên quan; các ngưỡng trong NFR được đối chiếu với giá trị trong mã nguồn khi viết test case                 | Rà soát thủ công          |
| Thiết kế kiến trúc theo module     | `ArchitectureFitnessTests` kiểm tra ranh giới giữa các tầng Domain, Application, Infrastructure, API và giữa các module                 | xUnit                     |
| Thiết kế dữ liệu                   | `EfCoreModelIntegrityTests` đối chiếu model EF Core với migration; migration phải chạy sạch trên PostgreSQL 18                          | xUnit, PostgreSQL 18      |
| Hợp đồng API                       | `ScaffoldContractTests` và bộ E2E chế độ API đối chiếu request, response với hướng dẫn hợp đồng API `docs/guides/api-contract-guide.md` | xUnit, Playwright         |
| Báo cáo và chú thích mã nguồn      | `pnpm docs:check` kiểm tra JSDoc, docstring, cấu trúc `index.md` và liên kết; `pnpm format:check` kiểm tra định dạng                    | Node.js, Python, Prettier |

### Chức năng trong phạm vi

| Phân hệ               | Use case  | Yêu cầu         | Trọng tâm kiểm thử                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | --------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tài khoản và Mod      | U101–U111 | FR-1-01–FR-1-13 | Đăng ký qua OTP, đăng nhập và khóa sau 5 lần sai, khôi phục và đổi mật khẩu, phiên đăng nhập, hồ sơ và ảnh đại diện, khóa và mở khóa User, lịch sử thao tác của Mod, nhật ký hoạt động User không chứa dữ liệu tài chính nhạy cảm (`/api/v1/mod/activity`, `U109`), phát hiện và xử lý cảnh báo hành vi bất thường (`/api/v1/mod/alerts*`, `U110`, cài đặt đầy đủ qua `PR #141`) |
| Ví và giao dịch       | U201–U212 | FR-2-01–FR-2-10 | Ví thủ công không âm, ví liên kết không sửa số tiền hay xóa giao dịch đồng bộ, chuyển tiền nội bộ, phân loại giao dịch đồng bộ, lưu trữ 30 ngày và khôi phục ví, tra cứu lịch sử                                                                                                                                                                                                 |
| Ngân sách và mục tiêu | U301–U309 | FR-3-01–FR-3-08 | Lập kế hoạch và phân bổ ngân sách, tiền chưa phân bổ, mục tiêu để dành, chi bằng tiền mục tiêu, tổng quan và báo cáo thu chi                                                                                                                                                                                                                                                     |
| Định kỳ và thông báo  | U401–U407 | FR-4-01–FR-4-07 | Lịch định kỳ, khoản đến hạn và quá hạn, xác nhận, bỏ qua, hủy xác nhận kỳ, đối chiếu với giao dịch đồng bộ, thông báo                                                                                                                                                                                                                                                            |
| Trợ lý Pumi           | U501–U506 | FR-5-01–FR-5-08 | Tạo nháp từ ảnh hóa đơn và câu tiếng Việt, xác nhận, hủy, hết hạn nháp, hỏi đáp và gợi ý ngân sách, hạn mức 15 lượt mỗi ngày                                                                                                                                                                                                                                                     |

### Phi chức năng trong phạm vi

| Yêu cầu                      | Nội dung kiểm thử                                                                                                                                                                                                                                          | Cách kiểm thử                                                                                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 Bảo mật               | Băm mật khẩu, xác thực JWT, phân quyền User và Mod, mỗi tài khoản chỉ thấy dữ liệu của mình, OTP hiệu lực 5 phút và vô hiệu sau lần sai thứ ba, tối đa 3 lần gửi mã trong 15 phút, giới hạn tần suất gọi API, kiểm tra định dạng và kích thước ảnh tải lên | `SecurityHardeningTests`, `IdentityWorkflowTests` và test case hệ thống                                                                                                                                                                  |
| NFR-02 Hiệu năng             | 95% lượt tải trang chính trong 3 giây; API ghi giao dịch, xem lịch sử, xem ngân sách phản hồi trong 2 giây; Pumi trả nháp hoặc câu trả lời trong 5 giây                                                                                                    | Đo bằng tab Network của trình duyệt kết hợp trace OpenTelemetry (Aspire Dashboard ở local và Better Stack trên môi trường triển khai), mỗi thao tác đo 20 lần, lấy phân vị 95 và ghi lại điều kiện mạng, kích thước ảnh                  |
| NFR-03 Dễ sử dụng            | Ghi một khoản chi thủ công trong tối đa 4 thao tác; lỗi nhập liệu chỉ rõ trường cần sửa; đăng nhập sai dùng thông báo chung                                                                                                                                | Test case hệ thống có đếm số thao tác                                                                                                                                                                                                    |
| NFR-04 Toàn vẹn dữ liệu      | Số dư không âm, sửa hoặc xóa giao dịch cập nhật cùng lúc số dư, ngân sách, mục tiêu, kỳ định kỳ; xác nhận lặp lại không ghi thêm giao dịch; biến động đến muộn không làm số dư lùi; ví liên kết chờ đối soát                                               | Test tích hợp trên PostgreSQL 18 thật (`FinancialWorkflowTests`, `LedgerWorkflowTests`, `LinkedWalletApiTests`, `DraftWorkflowTests`) và test hợp đồng OAuth, allowlist, đối soát (`SePayOAuthTests`, `SePayRedirectAllowlistHostTests`) |
| NFR-05 Tương thích           | Giao diện trên máy tính và thiết bị di động                                                                                                                                                                                                                | Playwright với Chrome desktop và Pixel 7; Edge, Firefox, Safari kiểm tra thủ công                                                                                                                                                        |
| NFR-06 Bảo trì và triển khai | Phân tầng, chia module, đóng gói Docker                                                                                                                                                                                                                    | `ArchitectureFitnessTests` và job build Dockerfile trong CI                                                                                                                                                                              |
| NFR-07 Hạn mức sử dụng       | 20 ví nguồn, 100 ví nguồn và ví mục đích, 200 giao dịch thủ công mỗi ngày, 15 lượt Pumi mỗi ngày kể cả khi gửi đồng thời                                                                                                                                   | Test tích hợp và test case giá trị biên                                                                                                                                                                                                  |

### Ngoài phạm vi

| Hạng mục                                                                                  | Lý do                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hệ thống của bên thứ ba: máy chủ SePay, Google OAuth, Gemini API, dịch vụ gửi email Brevo | Chỉ kiểm thử tại ranh giới tích hợp (adapter, webhook có chữ ký, xử lý lỗi và hết thời gian chờ) bằng test double; không kiểm thử tải hay quét bảo mật lên dịch vụ ngoài                                 |
| Kiểm tra bản ghi DNS MX và danh sách tên miền email tạm thời (dùng một lần) của NFR-01    | Mới mô phỏng ở chế độ Sandbox trên frontend; phía backend `.NET 10` kiểm tra cú pháp email chuẩn RFC, độ dài tối đa 254 ký tự, trùng lặp và xác minh quyền nhận thư trực tiếp qua bước nhập mã OTP Brevo |
| Kiểm thử chịu tải quy mô lớn                                                              | NFR-02 chỉ yêu cầu thời gian phản hồi ở mức sử dụng thông thường                                                                                                                                         |
| Ứng dụng Android và iOS đóng gói từ web                                                   | Nhóm chỉ kiểm thử bản web trên trình duyệt máy tính và trình duyệt di động                                                                                                                               |

## Chiến lược và các cấp độ kiểm thử

Nhóm tổ chức kiểm thử theo tháp bốn cấp. Ba cấp đầu chạy tự động trên GitHub Actions theo phạm vi tệp thay đổi (`changes` job trong `ci.yml` lọc nhánh `backend` và `frontend`); pull request chỉ được hợp nhất khi mọi cổng kiểm tra bắt buộc đạt. Cấp hệ thống do thành viên thực thi thủ công trên bản ghép hoàn chỉnh.

| Cấp                     | Đối tượng                                                                                                                                                                                                                                                                                                            | Công cụ                          | Thời điểm chạy                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Đơn vị (hộp trắng)      | Quy tắc domain .NET (`DomainModelUnitTests`, `TransactionTextParserTests`, `ArchitectureFitnessTests`); hàm domain và helper TypeScript của web                                                                                                                                                                      | xUnit, Vitest                    | CI chạy khi PR hoặc push chạm phạm vi backend/frontend tương ứng; thành viên chạy trước khi đẩy code                                                                                                                                |
| Tích hợp (hộp xám)      | Dịch vụ ứng dụng và API kết nối PostgreSQL 18 thật qua DI fixture (`PostgresWorkflowTests`) và `WebApplicationFactory` (`FullStackRtmCoverageTests`, `FinancialWorkflowTests`, `LinkedWalletApiTests`): luồng tài chính, hạn mức, khóa đồng thời, rollback liên module, migration. Adapter HTTP của web với mock API | xUnit với `PostgresFact`, Vitest | CI chạy PostgreSQL 18 khi có thay đổi backend và báo lỗi nếu có test bị bỏ qua (`notExecuted` khác 0); Vitest chạy khi có thay đổi frontend                                                                                         |
| Giao diện và hồi quy UI | Luồng màn hình chế độ Sandbox trên 4 cấu hình khung hình (`desktop 1672×941`, `Pixel 7 390×844` và kiểm tra ổn định bố cục `1440×900`, `390×844`); luồng chế độ API với mock API, có bơm lỗi qua `/__mock/faults`                                                                                                    | Playwright                       | PR chạm frontend chạy nhóm spec chức năng trên `desktop-chromium` (tách riêng `layout-stability.spec.ts`) và toàn bộ chế độ API; ma trận đầy đủ 4 khung hình chạy khi gọi `workflow_dispatch` hoặc trước khi chạy `deploy-prod.yml` |
| Hệ thống (hộp đen)      | Web, API và PostgreSQL 18 chạy thật (local qua Aspire hoặc môi trường staging/production); thực thi test case đặc tả, ghi kết quả thực tế và ảnh minh chứng                                                                                                                                                          | Thủ công                         | Sau khi tính năng của epic đã vào `main`                                                                                                                                                                                            |

## Kỹ thuật thiết kế test case

Test case được thiết kế theo các kỹ thuật dưới đây. Mỗi đặc tả có tiêu đề `TC-001 — <Tên test case>` mô tả hành vi cần kiểm chứng.

| Kỹ thuật                       | Áp dụng trong Pumo                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phân vùng tương đương          | Ảnh hóa đơn: lớp hợp lệ JPG, PNG; lớp không hợp lệ gồm định dạng khác và tệp đổi đuôi có chữ ký tệp sai. Ảnh đại diện: JPEG, PNG, WebP so với định dạng khác. Người gọi API Mod: Mod, User, chưa đăng nhập. Ví nguồn: thủ công so với liên kết                                                                                                                                    |
| Phân tích giá trị biên         | Số tiền 0đ, 1đ, đúng bằng số dư, số dư cộng 1đ và giới hạn 10^15 đ; mật khẩu 7 và 8 ký tự; OTP sai lần thứ 2 và thứ 3; đăng nhập sai lần thứ 4 và thứ 5; lượt Pumi thứ 15 và 16; ảnh hóa đơn 5 MB và 5 MB cộng 1 byte; ảnh đại diện 128 KiB, 1024×1024 và 1025×1024 điểm ảnh; ví nguồn thứ 20 và 21; tổng ví thứ 100 và 101; giao dịch thủ công thứ 200 và 201                    |
| Bảng quyết định                | Chi bằng tiền mục tiêu (U307, bảng bên dưới); phân loại giao dịch đồng bộ vào ví mục đích, mục tiêu hoặc ghép chuyển nội bộ (U210)                                                                                                                                                                                                                                                |
| Chuyển đổi trạng thái          | Vòng đời nháp Pumi, vòng đời ví nguồn, trạng thái kỳ định kỳ, trạng thái đối soát ví liên kết (bảng bên dưới)                                                                                                                                                                                                                                                                     |
| Kiểm chứng ý định và căn cứ AI | Với Pumi (U501–U506): khi tên ví hoặc mục đích mơ hồ phải trả trạng thái hỏi lại (`clarify`) thay vì tự đoán trừ nhầm ví; ảnh mờ hoặc không phải hóa đơn không tự bịa số tiền; nháp chờ xác nhận không đổi số dư ví nguồn; xác nhận lặp hoặc xác nhận nháp đã hủy không ghi trùng; câu trả lời và so sánh thu chi khớp chính xác dữ liệu trên PostgreSQL (loại trừ chuyển nội bộ) |
| Đoán lỗi và bơm lỗi            | Bấm xác nhận nháp hai lần liên tiếp; gửi đồng thời nhiều yêu cầu Pumi khi còn ít lượt; xóa mềm giao dịch khi chạm trần 200 lượt/ngày không được hoàn hạn mức; ghép chuyển nội bộ trên giao dịch đang gắn kỳ định kỳ; mất mạng ngay sau khi ghi sổ thành công; phiên bị thu hồi từ thiết bị khác; gọi API với ID dữ liệu của tài khoản khác                                        |

### Bảng quyết định cho chi bằng tiền mục tiêu

Bảng áp dụng cho U307, với X là số tiền khoản chi và R là số tiền còn dành của mục tiêu:

| Điều kiện và kết quả                      | Luật 1 | Luật 2 | Luật 3 | Luật 4 | Luật 5 |
| ----------------------------------------- | ------ | ------ | ------ | ------ | ------ |
| Mục tiêu đang hoạt động                   | Có     | Có     | Có     | Có     | Không  |
| X ≤ R                                     | Có     | Không  | Có     | Không  | –      |
| Khoản chi từ ví liên kết đã đồng bộ       | Không  | Không  | Có     | Có     | –      |
| Trừ số dư ví nguồn                        | Có     | Có     | Không  | Không  | Không  |
| Số đã dùng của mục tiêu tăng X            | Có     | Có     | Có     | Có     | Không  |
| Số còn dành sau thao tác                  | R − X  | 0đ     | R − X  | 0đ     | R      |
| Phần vượt X − R tính là bổ sung dùng ngay | Không  | Có     | Không  | Có     | Không  |
| Từ chối, dữ liệu giữ nguyên               | Không  | Không  | Không  | Không  | Có     |

### Chuyển đổi trạng thái cần kiểm thử

| Đối tượng   | Chuyển đổi hợp lệ                                                                                                                                                                                                                                                                                                                             | Chuyển đổi phải bị từ chối                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Nháp Pumi   | Chờ xác nhận → Đã xác nhận; Chờ xác nhận → Đã hủy; nháp từ ảnh Chờ xác nhận → Hết hạn sau 24 giờ                                                                                                                                                                                                                                              | Xác nhận nháp đã hủy hoặc đã hết hạn; xác nhận lần hai không tạo thêm giao dịch |
| Ví nguồn    | Đang dùng → Lưu trữ khi xóa ví đã có giao dịch; Lưu trữ → Đang dùng khi khôi phục trong 30 ngày; Lưu trữ → Xóa hẳn sau 30 ngày                                                                                                                                                                                                                | Khôi phục ví đã xóa hẳn                                                         |
| Kỳ định kỳ  | Đến hạn hoặc quá hạn → Đã xác nhận; Đến hạn hoặc quá hạn → Đã bỏ qua; Đã xác nhận → chưa xử lý khi hủy xác nhận                                                                                                                                                                                                                               | Xác nhận một kỳ hai lần                                                         |
| Ví liên kết | Đã đối soát → Chờ đối soát khi chi vượt số dư theo dõi, đồng bộ chạm trần 500 biến động, lỗi đồng bộ khi khôi phục ví, ngắt kết nối SePay OAuth, hoặc khi nguồn snapshot báo số dư 0đ / nhiều biến động cùng thời điểm khác số dư; Chờ đối soát → Đã đối soát khi xác nhận lại số dư thực tế (`confirmedBalanceVnd`) hoặc đối soát thành công | Dùng phần số dư chưa xác nhận để phân bổ ngân sách                              |

## Môi trường, công cụ và dữ liệu kiểm thử

### Môi trường

| Thành phần    | CI trên GitHub Actions                                      | Kiểm thử hệ thống                                                                                                                                                                                                |
| ------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hệ điều hành  | `ubuntu-latest`                                             | Windows trên máy thành viên; Linux cục bộ cho các lượt chạy API bổ sung; môi trường staging trên Cloudflare Pages và Render; production trên Azure Static Web Apps và Azure Container Apps (vùng `malaysiawest`) |
| Runtime       | .NET 10, Node.js 24, pnpm                                   | .NET 10, Node.js 24, pnpm, Aspire AppHost                                                                                                                                                                        |
| Cơ sở dữ liệu | Service `postgres:18-alpine`                                | PostgreSQL 18 trong Docker qua Aspire hoặc PostgreSQL 18 cài cục bộ                                                                                                                                              |
| Trình duyệt   | Chromium của Playwright: cấu hình Desktop Chrome và Pixel 7 | Chrome, Edge, Firefox trên máy tính; Safari và Chrome trên điện thoại                                                                                                                                            |

### Công cụ

| Công cụ                                                                      | Mục đích                                                                                                                                                              |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| xUnit, `WebApplicationFactory`, `PostgresFact`                               | Test đơn vị và tích hợp backend; `PostgresFact` chạy test với PostgreSQL thật khi có biến `PUMO_TEST_POSTGRES` và bị bỏ qua khi thiếu biến này                        |
| Vitest                                                                       | Test đơn vị domain, helper và adapter HTTP của web                                                                                                                    |
| Playwright                                                                   | Test giao diện chế độ Sandbox và chế độ API                                                                                                                           |
| Mock API (`scripts/mock-api`)                                                | Mô phỏng hợp đồng `/api/v1/*`; điều khiển dữ liệu và bơm lỗi qua `/__mock/reset`, `/__mock/state`, `/__mock/faults`                                                   |
| GitHub Actions                                                               | Chạy lint, typecheck, unit test, build hai chế độ, test .NET với PostgreSQL, E2E, build Dockerfile; kiểm tra bản build chế độ API không chứa thông tin đăng nhập demo |
| OpenTelemetry, Aspire Dashboard, Better Stack                                | Thu thập trace HTTP, truy vấn PostgreSQL và chỉ số phân vị độ trễ (`P50`, `P95`, `P99`) để đối chiếu hiệu năng NFR-02 và chẩn đoán lỗi khi kiểm thử hệ thống          |
| `pnpm audit --prod`, `dotnet list package --vulnerable --include-transitive` | Quét lỗ hổng đã biết trong thư viện phụ thuộc trước mỗi đợt nộp                                                                                                       |
| ESLint, `tsc`, Prettier, `pnpm docs:check`                                   | Kiểm tra tĩnh mã nguồn và tài liệu                                                                                                                                    |

### Dữ liệu kiểm thử

- Bộ test PostgreSQL tạo một cơ sở dữ liệu tên ngẫu nhiên cho mỗi lớp test và xóa khi chạy xong, nên các bộ test không dùng chung dữ liệu.
- Lời gọi HTTP tới dịch vụ ngoài như Gemini và SePay được thay bằng `StubHttpHandler`; thời gian được giả lập bằng `FakeTimeProvider` để kiểm tra hết hạn nháp, OTP và hạn mức theo ngày (`tests/api/TestDoubles.cs`).
- Chế độ Sandbox của web dùng dữ liệu mẫu cục bộ; mock API được đặt lại trạng thái trước mỗi test qua `/__mock/reset`.
- Kiểm thử hệ thống dùng tài khoản thử nghiệm riêng của nhóm. Ảnh hóa đơn mẫu không chứa thông tin cá nhân; không dùng mật khẩu hay số tài khoản ngân hàng thật trong tài liệu và ảnh minh chứng.

## Tiêu chí kiểm thử

| Tiêu chí | Nội dung                                                                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bắt đầu  | Solution và Aspire AppHost build không lỗi; migration chạy sạch trên PostgreSQL 18; `/health/ready` trả 200; test case đặc tả đã có dữ liệu đầu vào, kết quả mong muốn và được người phụ trách epic duyệt                                                                                                    |
| Tạm dừng | Dừng kiểm thử hệ thống khi đăng nhập hỏng, migration lỗi, API cốt lõi không phản hồi hoặc phát hiện lỗi Critical làm sai số dư                                                                                                                                                                               |
| Tiếp tục | Bản sửa đã qua toàn bộ CI; chạy lại các test case bị ảnh hưởng trước khi làm tiếp                                                                                                                                                                                                                            |
| Hoàn tất | Mọi job CI trên `main` đạt; ít nhất 5 chức năng, mỗi chức năng ít nhất 5 test case đặc tả đã thực thi và ghi Actual Output, Result (`Passed`, `Failed` hoặc `Chưa hoàn tất` kèm phần chưa kiểm tra); không còn lỗi Critical; lỗi Major, Minor và cảnh báo thư viện còn mở đều được ghi mức độ và hướng xử lý |

## Nhân sự và phân công

Người cài đặt một epic viết test tự động cho phần mình. Test case đặc tả của mỗi epic do một thành viên khác thực thi trên hệ thống chạy thật để tránh việc tự kiểm tra phần mình làm.

| Thành viên      | Mã số sinh viên | Trách nhiệm kiểm thử                         | Phạm vi phụ trách                                    | Thực thi chéo test case của |
| --------------- | --------------- | -------------------------------------------- | ---------------------------------------------------- | --------------------------- |
| Phan Ngọc Thức  | 24120228        | Điều phối kế hoạch kiểm thử, duy trì cổng CI | Epic 4 Định kỳ và thông báo                          | Epic 2, Epic 3              |
| Nguyễn Đắc Nhất | 24120011        | Kiểm thử phân hệ                             | Epic 1 Tài khoản và Mod                              | Epic 5                      |
| Bùi Phương Nam  | 24120502        | Kiểm thử phân hệ, tổng hợp kết quả kiểm thử  | Epic 2 Ví và giao dịch, Epic 3 Ngân sách và mục tiêu | Epic 4                      |
| Trần Kim Hữu    | 24120059        | Kiểm thử phân hệ và giao diện                | Epic 5 Pumi, giao diện, ảnh đại diện                 | Epic 1                      |

## Quản lý lỗi và tổng hợp kết quả

### Mức độ lỗi

| Mức độ   | Định nghĩa                                                                               | Hướng xử lý                         |
| -------- | ---------------------------------------------------------------------------------------- | ----------------------------------- |
| Critical | Sai số dư hoặc số tiền, mất dữ liệu, lộ dữ liệu giữa các tài khoản, không đăng nhập được | Sửa trước khi hợp nhất hoặc nộp bài |
| Major    | Chức năng chính sai kết quả và không có cách làm thay thế                                | Sửa trong đợt kiểm thử hiện tại     |
| Minor    | Lỗi hiển thị, câu chữ, hoặc có cách làm thay thế                                         | Ghi nhận, sửa khi còn thời gian     |

### Quy trình xử lý lỗi

1. Người kiểm thử tạo task lỗi trên Jira của nhóm, ghi test case liên quan, các bước tái hiện, kết quả mong muốn, kết quả thực tế, mức độ và ảnh minh chứng.
2. Người phụ trách module sửa lỗi trên nhánh `fix/...` và thêm test tự động tái hiện lỗi để chống hồi quy.
3. Pull request phải qua toàn bộ CI và được một thành viên khác review trước khi hợp nhất vào `main`.
4. Người kiểm thử chạy lại test case trên bản đã sửa, cập nhật Actual Output và Result rồi đóng task.

### Kết quả đo hiệu năng NFR-02

Phép đo thực hiện ngày 06/12/2026 với `Pumo.Api` biên dịch cấu hình `Release`, PostgreSQL 18 (`postgres:18-alpine`), bản build production của `apps/web` ở chế độ API, trình duyệt Playwright Chromium `1672×941` qua mạng loopback; thời gian phía máy chủ lấy từ OpenTelemetry. Dữ liệu đại diện gồm 3 ví nguồn tổng số dư đầu kỳ `50.000.000 ₫`, 4 ví mục đích, 2 mục tiêu tiết kiệm, 1 kế hoạch ngân sách tháng đã mở kỳ cùng 3 phân bổ bổ sung, 20 giao dịch lịch sử và 1 lịch định kỳ. Mỗi hạng mục chạy `20` lượt đo độc lập sau warm-up, không có lỗi console hay lỗi trang; `P95` là mẫu thứ `19` trong `20` mẫu sắp tăng dần:

| Hạng mục đo (NFR-02)                                          | Ngưỡng yêu cầu | Browser P50 | Browser P95 | Browser Max | OTel Server P50 | OTel Server P95 | OTel Server Max | Kết luận |
| ------------------------------------------------------------- | -------------- | ----------- | ----------- | ----------- | --------------- | --------------- | --------------- | -------- |
| Tải trang chính `#/overview` (hydrate đầy đủ DOM & API)       | `< 3.000 ms`   | 609,13 ms   | 642,13 ms   | 658,04 ms   | 31,46 ms        | 47,22 ms        | 51,42 ms        | Đạt      |
| API ghi giao dịch thủ công `POST /api/v1/ledger/transactions` | `< 2.000 ms`   | 54,70 ms    | 73,50 ms    | 79,50 ms    | 53,36 ms        | 72,20 ms        | 78,53 ms        | Đạt      |
| API xem lịch sử giao dịch `GET /api/v1/ledger/transactions`   | `< 2.000 ms`   | 5,40 ms     | 7,50 ms     | 8,20 ms     | 4,17 ms         | 5,71 ms         | 6,36 ms         | Đạt      |
| API xem ngân sách `GET /api/v1/planning/period-bundles`       | `< 2.000 ms`   | 9,40 ms     | 11,30 ms    | 11,90 ms    | 7,67 ms         | 9,51 ms         | 10,34 ms        | Đạt      |
| Trợ lý Pumi `POST /api/v1/pumi/assistant/query`               | `< 5.000 ms`   | 38,30 ms    | 73,70 ms    | 143,00 ms   | 37,23 ms        | 72,24 ms        | 141,66 ms       | Đạt      |

Ghi chú cấu hình đo Pumi và đối chiếu đầu vào ảnh hóa đơn `< 5 MB`:

- Phép đo `POST /api/v1/pumi/assistant/query` chạy `10 + 10` lượt trên 2 tài khoản thử nghiệm sau warm-up, giữ nguyên trần `12 lượt/phút` và `15 lượt/ngày`, dùng bộ phân giải cục bộ `LocalHeuristicTextRecognizer` khi chưa cấu hình `Pumi:GeminiKey`; dịch vụ Gemini nằm ngoài phạm vi đo tải (xem bảng Ngoài phạm vi). Giá trị Browser của bốn API còn lại đo theo `PerformanceResourceTiming.duration` (`wall-clock P95` lần lượt `74,40 ms`, `8,40 ms`, `12,40 ms`, `76,70 ms`).
- Đầu vào ảnh hóa đơn tại `POST /api/v1/pumi/drafts/receipt` với ảnh PNG mẫu `apps/web/src/assets/receipts/meal-sample.png` (`53.691 bytes`, dưới `5 MB`): tệp hợp lệ qua kiểm tra kích thước và chữ ký tệp (trả `503` vì chưa cấu hình Gemini, không trừ lượt Pumi); tệp sai chữ ký PNG bị từ chối `400`; tệp `5.242.881 bytes` bị chặn `413`.

### Kết quả quét lỗ hổng thư viện phụ thuộc

Kiểm tra ngày 11/12/2026:

- `pnpm audit --prod`: `No known vulnerabilities found`.
- `dotnet list Pumo.slnx package --vulnerable --include-transitive`: một cảnh báo mức High, [GHSA-jhxf-6qff-p2jg](https://github.com/advisories/GHSA-jhxf-6qff-p2jg), trên gói phụ thuộc gián tiếp `Microsoft.Bcl.Cryptography 10.0.2` ở ba dự án `Identity.API`, `Pumo.Api` và `Pumo.Api.Tests` (cảnh báo `NU1903` khi build). Chưa xử lý; cần nâng phiên bản gói chứa bản vá và chạy lại toàn bộ test backend.

### Tình hình xử lý lỗi qua 2 vòng kiểm thử

- **Vòng 1**: `10` Issue phát hiện qua kiểm thử tích hợp và kiểm thử chéo (`#108`, `#110`, `#111`, `#115`, `#117`, `#118`, `#120`, `#121`, `#123`, `#125`) đã được sửa, có test hồi quy và đã hợp nhất vào `main`.
- **Vòng 2 (hậu kiểm trước nộp)**: Issue `#135`, `#136` (10 lỗi Epic 2–3 trên Ledger, Planning và Web) và `#137` (8 lỗi Pumi và Web) đã đóng sau khi sửa và hợp nhất vào `main`.
- **Còn mở**: cảnh báo thư viện mức High ở mục quét lỗ hổng; ca `TC-095` chưa kiểm tra danh sách ứng viên trên giao diện (xem mục đặc tả). Một quan sát nhỏ khi chạy bổ sung: `record-and-confirm` cho kỳ có mục tiêu bắt buộc nhưng không chọn mục tiêu trả thông báo `Giao dịch không phù hợp hoặc đã xác nhận một kỳ khác.`, chưa nêu rõ cần chọn mục tiêu.

### Tổng hợp kết quả

Số test tự động lấy từ lượt chạy cục bộ ngày 11/12/2026 (PostgreSQL 18). Các bộ Playwright chỉ được liệt kê số ca bằng `playwright test --list`, chưa chạy lại trong đợt này.

| Cấp                              | Bộ test                                                                                                       | Số test         | Kết quả                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Đơn vị và tích hợp backend       | `tests/api` (xUnit), `33` tệp                                                                                 | 348             | 348 đạt, 0 lỗi, 0 bỏ qua                                                                                                       |
| Đơn vị và tích hợp web           | Vitest, `57` tệp                                                                                              | 329             | 329 đạt                                                                                                                        |
| Giao diện chế độ Sandbox         | `tests/e2e` (Playwright), `21` tệp, `4` cấu hình khung hình                                                   | 164             | Chưa chạy lại; `78` ca chức năng trên `20` tệp thuộc nhóm chạy trên `desktop-chromium` ở CI                                    |
| Giao diện chế độ API             | `tests/e2e-api` (Playwright), `10` tệp                                                                        | 52              | Chưa chạy lại                                                                                                                  |
| Công cụ kiểm tra và xuất báo cáo | `scripts/tests` (Python `unittest`), `5` tệp                                                                  | 94              | 94 kịch bản chạy, kết quả `OK`                                                                                                 |
| Hệ thống                         | Danh mục 128 test case ([danh sách test case](03-test-cases/01-test-case-list.md)), 7 chức năng × 5 ca đặc tả | 128 (35 đặc tả) | 34 `Passed`, 1 `Chưa hoàn tất` (`TC-095`), 0 `Failed`; chi tiết tại [mục đặc tả](03-test-cases/02-test-case-specifications.md) |

`Passed` nghĩa là mọi kết quả mong đợi của ca đã được quan sát; `Failed` là có ít nhất một kết quả mong đợi không đạt; `Chưa hoàn tất` là phần còn lại đạt nhưng còn bước chưa kiểm tra, ghi rõ trong Actual Output.
