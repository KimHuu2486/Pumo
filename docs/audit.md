# Phạm vi kiểm tra tài liệu

**Mốc đối chiếu** · [106fcfc](https://github.com/KimHuu2486/Pumo/commit/106fcfc) trên `main`. Bản phát hành gần nhất tại thời điểm rà soát là [v1.5.0](https://github.com/KimHuu2486/Pumo/releases/tag/v1.5.0). Mã trên nhánh chính có thể đi trước bản đang triển khai.

## Kết quả đối chiếu

| Chủ đề      | Đã kiểm tra và điều chỉnh                                                                                                                                                                                                                         | Nguồn                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| API         | Bổ sung chuyển phiên cookie, nhật ký người dùng, danh sách cảnh báo, xử lý cảnh báo và xóa chuyển khoản thủ công. Đối chiếu 132 cặp phương thức và đường dẫn Core (gồm 3 health probe) cùng 5 thao tác nội bộ Pumi Agent (137 mục trên Pumo Lab). | [Hợp đồng HTTP](guides/api-contract-guide.md), [kiểm thử danh mục](../apps/web/src/lab/api-catalog.test.ts) |
| AI Workflow | Tinh gọn `AGENTS.md` (bản đồ mã nguồn, định tuyến tài liệu, 6 bẫy CI), thêm cầu nối `CLAUDE.md`, đồng bộ `.github/copilot-instructions.md`, `CONTRIBUTING.md` và PR template; loại bỏ thông tin lỗi thời về XePay, Dependabot và số lượng E2E.    | [AGENTS.md](../AGENTS.md), [CONTRIBUTING.md](../CONTRIBUTING.md)                                            |
| Pumi        | 16 định nghĩa công cụ. Danh sách khả dụng phụ thuộc cấu hình. Mở hàng chờ phân loại không tự ghi sổ.                                                                                                                                              | [PumiToolbox](../apps/modules/Pumi/Pumi.Application/PumiToolbox.cs)                                         |
| Kiểm thử    | Phân biệt Sandbox, API mode với mock và kiểm thử backend trên PostgreSQL. Đếm theo cấu hình Playwright thay vì suy từ kết quả cũ.                                                                                                                 | [Hướng dẫn kiểm thử](guides/testing-guide.md), [CI](../.github/workflows/ci.yml)                            |
| Đồng thời   | Phân biệt khóa theo transaction và khóa theo phiên của worker hoặc migration.                                                                                                                                                                     | [Khóa theo phiên](../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/PostgresWorkerLeaderLock.cs)   |
| Phát hành   | Bổ sung đường chạy Lab và chế độ triển khai Web riêng.                                                                                                                                                                                            | [Lab](../.github/workflows/deploy-lab.yml), [Production](../.github/workflows/deploy-prod.yml)              |

## Cách sử dụng

Chỉ trang giới thiệu gốc [README.md](../README.md) có bản tiếng Anh đi kèm tại [en/README.md](../en/README.md). Các hướng dẫn kỹ thuật, báo cáo Template 0–3, hồ sơ truy vết và AI log cá nhân được giữ nguyên tiếng Việt để đảm bảo chính xác thuật ngữ và tránh bản dịch máy lệch nghĩa. Giữ nguyên mã định danh, ví dụ đầu vào, tên tệp và hình chụp gốc khi đối chiếu.

Kết quả kiểm thử đã ghi, ngày thực hiện, tỷ lệ đóng góp, thay đổi yêu cầu và AI log là hồ sơ theo thời điểm. Không dùng số liệu lịch sử làm số liệu CI hiện hành. Kiểm tra tự động bao phủ tệp Markdown, liên kết và cấu trúc. Chưa duyệt thủ công từng câu dịch, chưa xác thực lại các dịch vụ đang chạy hoặc tái thực thi toàn bộ ca kiểm thử đã ghi trong hồ sơ.

[Danh mục tài liệu](README.md) · [Hướng dẫn đóng góp](../CONTRIBUTING.md)
