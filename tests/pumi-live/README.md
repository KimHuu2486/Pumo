**Tiếng Việt** · [English](../../en/tests/pumi-live/README.md)

# Kiểm thử xuyên suốt Pumi

Bộ [Playwright](../../playwright.pumi-live.config.ts) chạy React qua Vite ở chế độ API. [Host .NET](LiveHost.cs) chạy Kestrel, tạo database riêng bằng fixture PostgreSQL của repo và đăng ký tài khoản thử qua Identity. [Agent](agent.py) chạy FastAPI và LangGraph thật. Hai adapter chỉ thay transport gọi Gemini bằng phản hồi cố định trong tiến trình kiểm thử. Không cần khóa Gemini.

## Chạy từ gốc repo

Cần .NET 10, Node 24, pnpm, uv và PostgreSQL 18 thử nghiệm. Đặt `PUMO_TEST_POSTGRES` trỏ vào database thử với quyền tạo database. Không dùng database người dùng. Fixture xóa database mang tên ngẫu nhiên của lượt chạy khi host kết thúc bình thường.

```powershell
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
uv sync --directory apps/pumi-agent --locked
dotnet build tests/pumi-live/Pumi.Live.csproj
pnpm exec playwright test --config playwright.pumi-live.config.ts
```

Để dùng Chromium có sẵn, đặt `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` thành đường dẫn trình duyệt. Chạy một worker và để trống các cổng loopback sau.

| Cổng | Vai trò                                                                                    |
| ---- | ------------------------------------------------------------------------------------------ |
| 4198 | Vite chuyển tiếp /api tới 3198                                                             |
| 3198 | API dùng Python cho cả ba thao tác                                                         |
| 3199 | API local không khóa Gemini                                                                |
| 3200 | API dùng Gemini .NET giả lập                                                               |
| 3201 | API trong tiến trình thứ hai, chỉ nháp văn bản qua Python, còn lại qua Gemini .NET giả lập |
| 8198 | Agent Python của lượt kiểm thử                                                             |

## Phạm vi

- U501, U506 dùng camera ảo Chromium để từ chối quyền, tải ảnh thay thế, xem trước, cấp quyền và chụp lại. Kiểm tra chỉ ảnh được chấp nhận mới tính lượt. Trước phát hành, lặp lại trên điện thoại thật với quyền camera đã cấp và sau khi thu hồi quyền.
- U502 kiểm tra mất phản hồi sau commit, lấy lại nháp bằng cùng requestId khi đổi provider, xác nhận hai lần, đối chiếu số dư và số bút toán trong PostgreSQL.
- U503–U505 kiểm tra số dư, ngày nhập trong câu, so sánh khi mẫu số bằng 0, thiếu ví mục đích và thiếu kỳ ngân sách. Kiểm tra so sánh qua form API và hủy nháp khi Agent đã dừng.
- Q1, Q2 và A1 kiểm tra giới hạn 12 yêu cầu/phút, tranh lượt thứ 15 giữa hai tiến trình .NET, cách ly tài khoản và thử lại sau lỗi 502. Hai yêu cầu tranh lượt phải cùng tới Gemini giả lập trước khi được phép trả kết quả.
- [Bộ hồi quy .NET](../api/DraftWorkflowTests.cs) tiếp tục kiểm tra rollback khi ghi sổ và mốc nửa đêm Việt Nam. [Các ca nghiệp vụ](../api/PumiUseCasesTests.cs) bổ sung các nhánh xử lý chi tiết.

Báo cáo `build/pumi-live/<sha>.json` dùng mã commit, mã phiên bản prompt Python, model thử, provider và span theo đường dẫn. Test ghép trace ID và parent span của cả ba thao tác. [CI](../../.github/workflows/pumi-agent.yml) chỉ tải báo cáo JSON lên artifact trong 7 ngày. Không ghi ảnh, nội dung yêu cầu, mật khẩu hay token vào báo cáo. Thời gian với model giả không dùng để kết luận NFR-02.
