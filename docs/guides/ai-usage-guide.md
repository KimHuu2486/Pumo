# Sử dụng AI

Khai báo trung thực AI hỗ trợ phân tích, thiết kế, code, test và tài liệu, gồm Codex hoặc công cụ khác. Mỗi thành viên chịu trách nhiệm hiểu, giải thích, kiểm chứng và hiệu chỉnh sản phẩm của mình.

Dùng [bảng AI Log sáu cột cho Template 0–2](../ai-logs/templates/AIlog-template0.template.md) (điền đúng đợt nộp), hoặc [mẫu AI Log cho Template 3](../ai-logs/templates/AIlog.template.md) tại `docs/ai-logs/templateN/<studentId>/AIlog.md`. Ghi công cụ, version/platform, ngày giờ kèm múi giờ, prompt, mục đích, đầu ra AI, phần tự làm, cách kiểm chứng và bằng chứng. Nếu không biết version, ghi không xác định thay vì đoán.

Ví dụ cách ghi khi thực sự có tương tác: mục đích “rà soát điều kiện tiền đề”; lưu prompt và đầu ra gốc, chỉ ra điều kiện đã tự sửa, dẫn đến đoạn đặc tả và tài liệu dùng đối chiếu. Đây là hướng dẫn ghi, không phải khai báo một lần sử dụng đã xảy ra.

Không dùng bản ghi trống như tuyên bố không sử dụng AI. Chỉ ghi không dùng khi chính thành viên đã xác minh đúng sự thật. Không bỏ thông tin nhằm che giấu hỗ trợ; không đưa credentials vào prompt hay bằng chứng công khai.

PDF AI được cung cấp thuộc CS10014; không áp dụng lệnh cấm/chế tài của học phần đó cho NMCNPM. Cần xác nhận guideline NMCNPM với GVTH trước khi nộp; xem [ghi chú nguồn](../ai-logs/README.md).

```sh
python3 scripts/docs/report.py ai --template template0 --format html
```

Thay `template0` bằng đợt báo cáo tương ứng (`template1`, `template2`, `template3`) rồi đọc lại báo cáo tổng hợp ở `build/reports/templateN/ai-usage.md` và `.html`.
