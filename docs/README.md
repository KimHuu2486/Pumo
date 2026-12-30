# Tài liệu Pumo

[Thử API trong Lab](guides/lab.md) · [Hợp đồng HTTP](guides/api-contract-guide.md) · [Phạm vi kiểm tra tài liệu](audit.md)

[Kiểm tra UI và UX](ui-audit/README.md) · 22 phát hiện kèm ảnh và tiêu chí kiểm tra lại.

## Từ yêu cầu đến minh chứng

```mermaid
flowchart LR
  A["Đề xuất"] --> B["Yêu cầu FR và NFR"]
  B --> C["Use case"] --> D["Thiết kế"]
  D --> E["Test case"] --> F["Minh chứng"]
  B -.-> G["Ma trận truy vết"]
  F -.-> G
```

Để tra một tính năng, mở [ma trận truy vết](traceability/requirements-traceability-matrix.md), tìm mã FR và đi theo các liên kết đến use case, thiết kế và test case. Các số liệu có ngày trong báo cáo và AI log phản ánh thời điểm thực hiện.

## Tài liệu theo nhóm

- [Project Proposal](template0-proposal/README.md).
- [Requirements Analysis](template1-analysis/README.md).
- [Software Design](template2-design/README.md).
- [Software Testing](template3-testing/README.md).
- [Hướng dẫn Pumi Agent](guides/pumi-agent-guide.md).
- [Tham chiếu các module](guides/modules-reference.md).
- [Handbook](guides/README.md).
- [AI Usage](ai-logs/README.md).
- [Traceability](traceability/README.md).

Báo cáo chỉnh sửa bằng Markdown. TODO, biểu mẫu trống và skeleton không phải nội dung hoàn thành; nhóm cần điền nội dung và minh chứng đã xác nhận trước khi nộp.
