# Kiểm thử

Chọn unit/integration cho logic và contract; dùng Playwright cho luồng trình duyệt khi ứng dụng đã sẵn sàng. Mỗi thành viên xây dựng và thực hiện test, lưu bằng chứng gắn với Issue và requirement. Fixture chỉ là dữ liệu thử, không phải kết quả thực tế.

Ví dụ tình huống cần phân tích khi nghiệp vụ được duyệt: giao dịch nháp không thay đổi số dư trước xác nhận; xác nhận thất bại không cập nhật một phần dữ liệu. Không coi ví dụ này là test case đã đặc tả hoặc đã chạy.

```sh
pnpm test
pnpm test:api
pnpm test:e2e
```

Vitest kiểm tra mã TypeScript. `pnpm test:api` chạy kiểm thử ASP.NET Core qua .NET SDK. Dependencies, trình duyệt Playwright và dịch vụ cần thiết phải có trước; chỉ cài khi được cho phép. Ghi lệnh, môi trường, dữ liệu, actual result và bằng chứng sau khi chạy. Chưa chạy thì giữ trạng thái chưa thực hiện, không điền PASS/FAILED.

Dùng [mẫu test case](../template3-testing/test-cases/test-case.template.md). Template 3 yêu cầu đặc tả ít nhất 5 chức năng, mỗi chức năng ít nhất 5 cases theo DOCX. Liên kết Requirement ID, Use Case và test trong [RTM](../traceability/requirements-traceability-matrix.md).

## Frontend prototype

Vitest dùng môi trường Node để kiểm tra schema trong shared, công thức số dư/ngân sách/báo cáo, command và repository cục bộ. Các tình huống gồm số tiền/ngày không hợp lệ, chi đúng số dư, chi vượt ngân sách, phân bổ không tạo thu/chi, retry operation ID, lỗi ghi storage, snapshot hỏng và reset giữ key không liên quan.

Playwright kiểm tra production build tại `/Pumo/` qua Vite preview, không dùng dev server làm bằng chứng base path. Chuẩn bị build trước khi chạy:

```bash
pnpm --filter @pumo/shared build
pnpm --filter @pumo/web build
pnpm test:e2e
```

Mỗi test có browser context riêng. Các project mặc định là Chromium desktop 1672×941 và mobile 390×844. Bộ responsive còn kiểm tra 320, 767/768, 1024, 1279/1280, 1366, 1440 và 1480 px tại zoom 100%. Cần browser có sẵn; không tự cài khi thiếu. Với browser portable đã được cấp quyền, đặt `PLAYWRIGHT_BROWSERS_PATH` tới thư mục chứa các browser Playwright, hoặc `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` tới executable Chromium tương thích.

Tài khoản kiểm thử: `kimhuu@example.com` / `PumoDemo!2026`, không in trên UI đăng nhập. Reset chỉ có trong menu Kim Hữu khi mở `/Pumo/?demoTools=1#/overview`; query trong hash không bật công cụ. Mặc định không có nhãn/nút demo; lỗi tải có Thử lại/Khôi phục với xác nhận.

Smoke test dùng input đăng nhập thật. Các suite khác kiểm tra hai bộ số trong spec, đường ghi chi thông thường bốn thao tác, validation/hủy, save error/thử lại, reload, reset, corruption và responsive. Lỗi lưu được tạo xác định trong browser test bằng cách chặn ghi đúng key tài chính; không có nút gây lỗi trong UI.

Đồng hồ cố định 30/11/2026 18:00. Fixture mới có 10 giao dịch nhưng giữ tổng thu 100.000 ₫, chi 800.000 ₫ và tài sản 6.350.000 ₫. Tổng quan/Báo cáo mặc định xem 01–11/11 với 11 điểm mỗi chuỗi, tổng thu 0 ₫ và chi 400.000 ₫ theo fixture mới; chọn đầy đủ tháng vẫn có 30 điểm và tổng thu/chi 100.000/800.000 ₫. Mốc xem biểu đồ không sửa đồng hồ hoặc ngày lưu. Đường cubic monotone không vượt điểm dữ liệu, ngày trống bằng 0; lọc hỗ trợ 01/10–30/11/2026. `ui-revision.spec.ts` kiểm tra bố cục Pumi, nội dung UI, opt-in reset, tương tác chart và snapshot Nov 6 có giao dịch/phân bổ đã lưu: sau nâng đồng hồ mọi bản ghi, revision và operation ID phải giữ nguyên. Repository test kiểm tra migration lỗi ghi, snapshot hỏng và command nguyên khối. Không tự reset dữ liệu trình duyệt dùng chung để có ảnh đẹp.

`chart-refinement.spec.ts` kiểm tra hai màn dùng cùng phạm vi mặc định, tổng/tooltip đúng phạm vi chọn, vùng tô theo cùng đường cong và tooltip hai đầu/đỉnh không tràn chart. Unit `monotone-path.test.ts` kiểm tra điểm 0, đỉnh/đáy, đoạn bằng 0, tính liên tục và khoảng x không đều.

`visual.spec.ts` chụp các màn trong kịch bản vào output của test sau khi font/asset sẵn sàng. `build/test-results/` và `build/playwright-report/` là bằng chứng local bị Git ignore và không thuộc nguồn lint/format. Ảnh này cần review với Figma gốc cùng viewport/DPR và trạng thái dữ liệu; việc tạo ảnh không tự xác nhận UI đã khớp mẫu. Chỉ cập nhật baseline sau khi đã xem khác biệt, không tự chấp nhận ảnh mới để làm test xanh.

Playwright mobile là giả lập viewport, không phải bằng chứng chạy trên điện thoại thật. Kiểm tra link Pages thật, Firefox/WebKit và Safari/iOS/Android thực tế phải được ghi riêng khi đã thực hiện. Xem [spec frontend](../plans/frontend-prototype-spec.md) để đối chiếu tiêu chí DEMO-01–14.
