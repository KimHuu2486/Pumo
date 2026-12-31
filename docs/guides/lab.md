# Pumo Lab

Dùng Lab trực tuyến tại [lab.pumo.uk](https://lab.pumo.uk) (hoặc chạy cục bộ bên dưới) để đối chiếu hợp đồng API với thao tác trên dữ liệu mẫu. [Danh mục](../../apps/web/src/lab/api-catalog.ts) mô tả 112 thao tác Core và 5 thao tác nội bộ của Pumi. Chỉ các thao tác được cho phép mới có **Try it**.

## Chạy trên máy

Từ thư mục gốc đã cài phụ thuộc, mở PowerShell và chạy trong một phiên riêng.

```powershell
$env:VITE_LAB_MODE = 'true'
$env:VITE_PUMO_API_MODE = 'false'
$env:VITE_BASE_PATH = '/'
pnpm --filter @pumo/web dev --port 5280 --strictPort
```

Mở [Lab cục bộ](http://127.0.0.1:5280/). Cổng 5280 chỉ áp dụng cho lệnh trên. Không nhập thông tin đăng nhập thật hoặc dữ liệu tài chính cá nhân.

```mermaid
flowchart TD
  R["API Reference"] --> E{"Cho phép thử?"}
  E -->|Không| D["Xem hợp đồng và ví dụ"]
  E -->|Có| T["Try it"]
  T --> V{"Phiên, đường dẫn và JSON hợp lệ?"}
  V -->|Không| F["Xem lỗi, sửa đầu vào"]
  V -->|Có| S["Xử lý trong trình duyệt"]
  S --> O["Xem phản hồi và kiểm tra sổ mẫu"]
```

## Thử một lần ghi và một lần lỗi

1. Chọn **Ghi giao dịch** trong API Reference rồi mở **Try it**. Kiểm tra các mã ví trong mẫu và số tiền trước khi gửi.
2. Gửi vào sandbox. So sánh phản hồi với số dư trong ứng dụng. Với thao tác tạo giao dịch có `requestId`, gửi lại cùng yêu cầu có thể vẫn trả `200`. Kiểm tra xem số dư có đổi lần thứ hai hay không.
3. Thay nội dung JSON bằng một dấu `{` và gửi. Sandbox trả `400` khi không phân tích được JSON. Dùng **Nạp mẫu** để khôi phục đầu vào và **Đổi requestId** khi thực sự muốn tạo giao dịch mới.

[Trình xử lý sandbox](../../apps/web/src/lab/sandbox-api.ts) dùng dữ liệu cục bộ. Kết quả này không xác nhận rằng máy chủ, cookie, giới hạn tần suất hoặc PostgreSQL đang hoạt động. Để kiểm tra HTTP, xem [hợp đồng API](api-contract-guide.md) và [hướng dẫn kiểm thử](testing-guide.md).

## Xem lại request mà không gửi lại

Mở rộng **Lịch sử request** trong **Try it**. Tìm kiếm hoặc lọc theo phương thức HTTP và mã trạng thái, rồi chọn một request để xem lại JSON, phản hồi và luồng xử lý. Trình duyệt lưu tối đa 100 mục trong [IndexedDB](../../apps/web/src/lab/request-archive.ts). Chỉ dùng dữ liệu mẫu.

Dùng **Time Travel** để đi qua từng bước đã ghi. Ở bước cuối, **Database Inspector** so sánh dữ liệu sandbox trước và sau thao tác. Nếu gửi trùng request, hãy kiểm tra xem sổ có giữ nguyên hay không. Xóa lịch sử vẫn giữ nguyên sổ sandbox.
