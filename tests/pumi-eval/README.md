**Tiếng Việt** · [English](../../en/tests/pumi-eval/README.md)

# So sánh adapter Gemini của Pumi

Chạy từ gốc repo, dùng .NET 10 và Python 3.12. Runner tự mở Agent trên loopback bằng token ngẫu nhiên. Không kết nối database hoặc tạo giao dịch.

```powershell
uv sync --directory apps/pumi-agent --locked
dotnet build tests/pumi-eval/Eval.csproj
uv run --project apps/pumi-agent --frozen python tests/pumi-eval/run.py
```

Mặc định kiểm tra 6 đường gọi qua transport giả của Gemini. CI chỉ chạy chế độ này. Khi được cấp ngân sách và secret `PUMI_GEMINI_KEY`, `PUMI_GEMINI_MODEL`, chạy lại lệnh cuối với `--real`. Lệnh thật có thể tính phí tối đa 120 lần gọi tuần tự, không retry. Hai provider thay phiên gọi trước trên cùng đầu vào. Mỗi bên chạy 20 lượt mỗi nhóm, lặp 5 câu ý định, 5 câu thu chi và một ảnh hóa đơn tổng hợp. Chỉ so khớp ý định và ví của câu hỏi số dư, tiền và chiều của văn bản, tiền, chiều, ngày và cửa hàng của ảnh.

## Đọc kết quả

Báo cáo `build/pumi-eval/*.json` ghi SHA, hash nguồn prompt, model, chế độ, từng thời gian gọi và bảng P50/P95 theo provider và thao tác. Mẫu 0 bao gồm lần gọi đầu cho từng đường. Không lưu prompt, ảnh, câu trả lời hoặc thông báo lỗi của provider. Mã thoát khác 0 khi sai đáp án, timeout, thiếu mẫu hay lỗi. Kiểm tra nhóm có errors trước, đối chiếu outcome và mã mẫu. Không chạy lại vòng trả phí tự động.

Đây là số đo adapter. Chỉ mở lưu lượng sau khi đạt [hướng dẫn kiểm thử](../../docs/guides/testing-guide.md) trên giao diện thật. Ghi thêm môi trường mạng, chi phí từ bảng sử dụng Gemini, thời gian từ gửi đến hiển thị, quyền truy cập, quota và trạng thái sổ. Nếu có sai tiền, sai chủ, trùng giao dịch, hoặc dưới 95% lượt hiển thị đúng trong 5 giây, giữ provider cũ và điều tra trước khi chuyển tiếp.
