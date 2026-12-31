# Bản đồ tri thức Pumo

Tài liệu kỹ thuật của Pumo xoay quanh 3 bài toán cốt lõi:

- **Modularity:** tách 6 miền nghiệp vụ trên 6 schema PostgreSQL riêng, cấm truy vấn chéo bảng (kiểm chứng bởi `ArchitectureFitnessTests.cs`).
- **Consistency:** commit xuyên module nguyên tử trong một `DbTransaction` và 4 lớp chống race/trùng mà không cần Redis.
- **Trust:** AI sidecar (`127.0.0.1:8000`) không cầm thông tin đăng nhập database; `.NET 10` kiểm chứng mọi con số và người dùng bấm xác nhận trước khi ghi sổ.

[Thử API trên Pumo Lab](https://lab.pumo.uk) · [Hướng dẫn chạy Lab](guides/testing-guide.md) · [Hợp đồng HTTP](guides/api-contract-guide.md)

## Lộ trình đọc theo tác vụ

| Bạn muốn làm gì?                                   | Đọc theo thứ tự                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Onboarding nhanh cho AI agent / dev mới (60 giây)  | [AGENTS.md](../AGENTS.md) (bản đồ mã nguồn, bẫy CI và định tuyến tài liệu)                                               |
| Hiểu toàn cảnh hệ thống                            | [README gốc](../README.md) → [Kiến trúc & vận hành](guides/architecture-guide.md)                                        |
| Hiểu chống trùng, khóa, worker và sync/async       | [Kiến trúc, 6 module & Concurrency](guides/architecture-guide.md) (Mục 4.4)                                              |
| Tra ranh giới và bảng của từng module              | [Kiến trúc, 6 module & Concurrency](guides/architecture-guide.md) (Mục 2) → [Hợp đồng API](guides/api-contract-guide.md) |
| Tìm hiểu trợ lý Pumi & Bot Telegram/Zalo           | [Kiến trúc & vận hành Pumi Agent](guides/pumi-agent-guide.md)                                                            |
| Chạy kiểm thử API / E2E / live                     | [Hướng dẫn kiểm thử](guides/testing-guide.md)                                                                            |
| Đọc hồ sơ yêu cầu, thiết kế và minh chứng học phần | [Ma trận truy vết](traceability/requirements-traceability-matrix.md) → các thư mục `template0..3`                        |

## 12 câu hỏi kiểm chứng

Sau khi đọc xong [Kiến trúc, 6 module & Concurrency](guides/architecture-guide.md), bạn có thể tự trả lời các câu hỏi sau mà không cần hỏi team:

1. Vì sao 6 module có schema riêng nhưng vẫn commit nguyên tử trong một lần ghi?
2. Vì sao không được tự `SELECT` bảng của module khác?
3. Một lệnh phân bổ làm thay đổi `Unallocated` như thế nào?
4. Hai lệnh phân bổ đồng thời (`80.000 ₫` và `70.000 ₫` trên `100.000 ₫`) được xử lý ra sao?
5. Vì sao `RequestId` không thay thế được `#0 Owner` lock?
6. Chuyện gì xảy ra nếu một integration event handler ném lỗi trước khi `COMMIT`?
7. Vì sao `FinancialStateChangedEvent` cần gom trùng bằng `HashSet`?
8. Vì sao `#91 WorkerLeader` và `#97 StartupMigration` cần kết nối riêng `PumoDirect`?
9. Vì sao `EmailDeliveryWorker` dùng `FOR UPDATE SKIP LOCKED` thay vì bầu một leader duy nhất?
10. Khi Telegram/Zalo gửi thông báo thất bại sau `COMMIT`, giao dịch tài chính có bị rollback không?
11. Python sidecar có thể tự ý ghi giao dịch vào PostgreSQL không?
12. Muốn thêm một nghiệp vụ tài chính mới thì đặt hợp đồng, khóa và test kiểm chứng ở đâu?

## Engineering Handbook

- [Kiến trúc, 6 module & Concurrency](guides/architecture-guide.md) — toàn cảnh `.NET 10`, ranh giới 6 module, 4 lớp chống race/trùng, 9 Advisory Locks, worker đa replica và CI/CD.
- [Hợp đồng dữ liệu Frontend ↔ Backend](guides/api-contract-guide.md) — tệp tra cứu lớn (~84 KB): tìm theo heading/endpoint hoặc `core-contracts.json`.
- [Hướng dẫn kiến trúc và vận hành Pumi Agent](guides/pumi-agent-guide.md) — 16 công cụ allowlist, `PumiFactSheet` và Bot Telegram / Zalo.
- [Hướng dẫn kiểm thử & Pumo Lab](guides/testing-guide.md) — chiến lược L1–L4, Playwright CI và sandbox tương tác `lab.pumo.uk`.
- [Hướng dẫn đóng gói và nộp bài](guides/submission-guide.md) — quy trình xuất báo cáo và đóng gói hồ sơ học phần.

## Hồ sơ học phần & kiểm toán

```mermaid
flowchart LR
  A["Đề xuất"] --> B["Yêu cầu FR và NFR"]
  B --> C["Use case"] --> D["Thiết kế"]
  D --> E["Test case"] --> F["Minh chứng"]
  B -.-> G["Ma trận truy vết"]
  F -.-> G
```

- [Project Proposal](template0-proposal/README.md) · [Requirements Analysis](template1-analysis/README.md) · [Software Design](template2-design/README.md) · [Software Testing](template3-testing/README.md)
- [Traceability](traceability/README.md) · [AI Usage](ai-logs/README.md)

Các số liệu có ngày trong báo cáo học phần và AI log phản ánh thời điểm thực hiện.

> Nhóm `template0..3`, `traceability` và `ai-logs` là hồ sơ học phần lịch sử (~2,9 MB); bỏ qua khi làm tác vụ kỹ thuật thông thường trừ khi được yêu cầu trực tiếp.
