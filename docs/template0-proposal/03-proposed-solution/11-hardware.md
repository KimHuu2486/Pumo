## Phần cứng

Để hệ thống Pumo vận hành ổn định, đáp ứng tốt trải nghiệm người dùng trên các nền tảng và bảo đảm hiệu năng xử lý dữ liệu tài chính, cấu hình phần cứng tối thiểu và khuyến nghị cho từng môi trường được xác định như sau:

### Yêu cầu đối với thiết bị người dùng

Hệ thống Pumo được xây dựng dưới dạng ứng dụng Web đáp ứng đa kênh gồm Web App trên máy tính và Mobile Web trên điện thoại di động. Do đó, hệ thống không đòi hỏi thiết bị người dùng phải có cấu hình chuyên biệt:

- Thiết bị truy cập: Máy tính cá nhân, máy tính bảng hoặc điện thoại thông minh có trang bị trình duyệt web hiện đại như Google Chrome, Mozilla Firefox, Apple Safari hoặc Microsoft Edge.
- Bộ nhớ RAM: Tối thiểu 2 GB RAM, khuyến nghị từ 4 GB RAM trở lên để bảo đảm hiển thị mượt mà các bảng thống kê dòng tiền và biểu đồ ngân sách.
- Màn hình hiển thị: Độ phân giải tối thiểu 1280 x 720 px trên máy tính và 375 x 667 px trên thiết bị di động.
- Thiết bị nhập liệu: Bàn phím và chuột máy tính hoặc màn hình cảm ứng trên thiết bị di động.
- Máy ảnh camera: Khuyến nghị camera từ 8 MP trở lên trên điện thoại thông minh để chụp ảnh hóa đơn thanh toán phục vụ chức năng bóc tách ký tự tự động của trợ lý Pumi.
- Kết nối mạng: Đường truyền Internet ổn định qua Wi-Fi, mạng 4G hoặc 5G với băng thông tối thiểu 1 Mbps, khuyến nghị từ 5 Mbps trở lên để tải trang và đồng bộ dữ liệu tức thì.

### Yêu cầu đối với máy chủ vận hành và cơ sở dữ liệu

Dựa trên kiến trúc 3-Tier tinh gọn với tầng ứng dụng xây dựng trên nền tảng C# 14 kết hợp ASP.NET Core Web API .NET 10 LTS, Entity Framework Core 10, hệ quản trị cơ sở dữ liệu quan hệ PostgreSQL 18, bộ đệm phân tán Redis 8 In-Memory cùng kho lưu trữ tệp chứng từ Object Storage:

- Máy chủ ứng dụng và cổng Gateway: Triển khai dưới dạng bộ chứa ảo hóa container trên hạ tầng đám mây. Cấu hình tối thiểu gồm 2 nhân vi xử lý ảo vCPU, bộ nhớ 2 GB đến 4 GB RAM, dung lượng lưu trữ 20 GB ổ cứng thể rắn SSD NVMe và cổng mạng 100 Mbps không giới hạn lưu lượng truy cập.
- Máy chủ cơ sở dữ liệu và bộ nhớ đệm: Triển khai cơ sở dữ liệu PostgreSQL 18 và Redis 8. Cấu hình tối thiểu gồm 1 đến 2 nhân vi xử lý ảo vCPU, bộ nhớ 2 GB đến 4 GB RAM, dung lượng lưu trữ 20 GB ổ cứng thể rắn SSD có thiết lập cơ chế sao lưu dữ liệu tự động định kỳ.
- Hạ tầng lưu trữ đối tượng và xử lý trí tuệ nhân tạo: Ảnh chứng từ hóa đơn được lưu trên Object Storage độc lập. Toàn bộ tác vụ tính toán chuyên sâu về thị giác máy tính như nhận diện ký tự quang học OCR từ ảnh chụp hóa đơn và bóc tách ngôn ngữ tự nhiên NLP được ủy thác cho hạ tầng đám mây của Google thông qua dịch vụ Gemini 3 Flash API. Nhờ mô hình tích hợp API đám mây, máy chủ nội bộ không cần trang bị bộ xử lý đồ họa GPU chuyên dụng đắt đỏ, giúp tiết kiệm chi phí vận hành nhưng vẫn duy trì tốc độ phản hồi cao.

### Yêu cầu đối với đội ngũ phát triển và kiểm thử

- Hệ điều hành máy tính: Windows 11, macOS hoặc các bản phân phối Linux phổ biến.
- Vi xử lý CPU: Tối thiểu 4 nhân thực với xung nhịp từ 2.0 GHz trở lên.
- Bộ nhớ RAM: Tối thiểu 8 GB RAM, khuyến nghị từ 16 GB RAM trở lên để vận hành đồng thời môi trường phát triển .NET 10 SDK, môi trường Node.js phục vụ công cụ đóng gói Vite 8, các dịch vụ cơ sở dữ liệu PostgreSQL 18 và Redis 8 chạy trong bộ chứa ảo hóa container cùng bộ công cụ kiểm thử tự động.
- Dung lượng lưu trữ: Tối thiểu 20 GB dung lượng ổ cứng SSD còn trống để lưu trữ mã nguồn dự án, các gói thư viện phụ thuộc NuGet và npm packages cùng dữ liệu kiểm thử giả lập.
