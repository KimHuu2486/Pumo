**Tiếng Việt** · [English](../en/docs/audit.md)

# Phạm vi kiểm tra tài liệu

**Mốc đối chiếu** · [a231238](https://github.com/KimHuu2486/Pumo/commit/a231238) trên `main`. Bản phát hành gần nhất tại thời điểm rà soát là [v1.4.0](https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0). Mã trên nhánh chính có thể đi trước bản đang triển khai.

README và hướng dẫn Lab đã cập nhật thêm Pumo Tối giản và lịch sử request đến [5fcc533](https://github.com/KimHuu2486/Pumo/commit/5fcc533).

## Kết quả đối chiếu

| Chủ đề    | Đã kiểm tra và điều chỉnh                                                                                                                                                         | Nguồn                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| API       | Bổ sung chuyển phiên cookie, nhật ký người dùng, danh sách cảnh báo, xử lý cảnh báo và xóa chuyển khoản thủ công. Đối chiếu 112 cặp phương thức và đường dẫn, gồm 3 health probe. | [Hợp đồng HTTP](guides/api-contract-guide.md), [kiểm thử danh mục](../apps/web/src/lab/api-catalog.test.ts) |
| Pumi      | 16 định nghĩa công cụ. Danh sách khả dụng phụ thuộc cấu hình. Mở hàng chờ phân loại không tự ghi sổ.                                                                              | [PumiToolbox](../apps/modules/Pumi/Pumi.Application/PumiToolbox.cs)                                         |
| Kiểm thử  | Phân biệt Sandbox, API mode với mock và kiểm thử backend trên PostgreSQL. Đếm theo cấu hình Playwright thay vì suy từ kết quả cũ.                                                 | [Hướng dẫn kiểm thử](guides/testing-guide.md), [CI](../.github/workflows/ci.yml)                            |
| Đồng thời | Phân biệt khóa theo transaction và khóa theo phiên của worker hoặc migration.                                                                                                     | [Khóa theo phiên](../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/PostgresWorkerLeaderLock.cs)   |
| Phát hành | Bổ sung đường chạy Lab và chế độ triển khai Web riêng.                                                                                                                            | [Lab](../.github/workflows/deploy-lab.yml), [Production](../.github/workflows/deploy-prod.yml)              |

## Cách sử dụng

Các báo cáo Template 0–3, hồ sơ truy vết và AI log cá nhân đã nộp được giữ nguyên tiếng Việt. Các liên kết đến hồ sơ này mở bản gốc. Chọn **English** để mở đúng trang tiếng Anh và **Tiếng Việt** để quay lại. Bản tiếng Anh có hỗ trợ dịch máy cục bộ. Giữ nguyên mã định danh, ví dụ đầu vào, tên tệp và hình chụp gốc khi đối chiếu. Các hình gốc có thể chứa tiếng Việt.

Kết quả kiểm thử đã ghi, ngày thực hiện, tỷ lệ đóng góp, thay đổi yêu cầu và AI log là hồ sơ theo thời điểm. Không dùng số liệu lịch sử làm số liệu CI hiện hành. Kiểm tra tự động bao phủ tệp Markdown, liên kết và cấu trúc. Chưa duyệt thủ công từng câu dịch, chưa xác thực lại các dịch vụ đang chạy hoặc tái thực thi toàn bộ ca kiểm thử đã ghi trong hồ sơ.

[Danh mục tài liệu](README.md) · [Hướng dẫn đóng góp](../CONTRIBUTING.md)
