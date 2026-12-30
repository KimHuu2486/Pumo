**Tiếng Việt** · [English](../en/.github/copilot-instructions.md)

# Hướng dẫn GitHub Copilot cho Pumo

[AGENTS.md](../AGENTS.md) là nguồn quy định duy nhất về kiến trúc, bảo mật, các bất biến tài chính, giới hạn bắt buộc và lệnh kiểm chứng.

## Ưu tiên khi review PR

- Báo lỗi hồi quy cụ thể do thay đổi trong PR gây ra. Nêu dòng bị ảnh hưởng, đầu vào hoặc chuỗi thao tác gây lỗi, tác động quan sát được và bài kiểm thử hồi quy tập trung vào lỗi đó.
- Phân biệt kết quả đã kiểm chứng với dự đoán. Kiểm tra các job CI và stage Docker thực sự đã chạy trước khi dựa vào trạng thái thành công của workflow.
- Tách cập nhật phụ thuộc khỏi thay đổi định dạng không liên quan. Nếu trình định dạng báo lỗi trên tệp chưa sửa, kiểm tra và báo chênh lệch phiên bản công cụ.
- Không in thông tin đăng nhập, khóa webhook, OTP, hóa đơn gốc hay hồ sơ tài chính cá nhân.
