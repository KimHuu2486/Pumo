## Cài đặt phần mềm

- **Thời gian thực hiện:** 16/11/2026 - 04/12/2026.
- **Người tham gia:** Tất cả thành viên trong nhóm (Trần Kim Hữu và Nguyễn Đắc Nhất chuyên trách Frontend UI/UX; mỗi cá nhân trực tiếp lập trình Backend API và logic nghiệp vụ cho phân hệ mình phụ trách).
- **Mục tiêu:** Hiện thực hóa toàn bộ bản vẽ thiết kế trên Figma và đặc tả kỹ thuật thành mã nguồn hoàn chỉnh chạy thực tế; bảo đảm tính đồng nhất, thẩm mỹ của giao diện Web và tính toàn vẹn của logic nghiệp vụ dữ liệu.

**Kế hoạch công việc cụ thể:**

| STT | Công việc cụ thể                                                                                                           |   Thời gian   | Người phụ trách                |
| :-: | :------------------------------------------------------------------------------------------------------------------------- | :-----------: | :----------------------------- |
|  1  | Xây dựng hạ tầng Monorepo, cấu hình cơ sở dữ liệu SQLite/PostgreSQL và Prisma Client                                       | 16/11 - 18/11 | Bùi Phương Nam, Phan Ngọc Thức |
|  2  | **Khởi tạo bộ khung Frontend (UI Kit):** Cài đặt Tailwind CSS, dựng Layout chung (Sidebar, Navbar, Theme Pumo)             | 16/11 - 18/11 | Trần Kim Hữu, Nguyễn Đắc Nhất  |
|  3  | **Lập trình Frontend UI/UX:** Cắt toàn bộ giao diện 5 phân hệ theo bản vẽ thiết kế Figma sang React components             | 18/11 - 23/11 | Trần Kim Hữu, Nguyễn Đắc Nhất  |
|  4  | **Lập trình Backend Phân hệ 1:** API Quản lý Tài khoản, mã hóa mật khẩu, Middleware xác thực JWT                           | 24/11 - 01/12 | Nguyễn Đắc Nhất                |
|  5  | **Lập trình Backend Phân hệ 2:** API CRUD Ví nguồn/mục đích, logic luân chuyển tiền, quản lý sổ giao dịch                  | 24/11 - 01/12 | Bùi Phương Nam                 |
|  6  | **Lập trình Backend Phân hệ 3:** API Thiết lập hạn mức ngân sách, truy vấn dữ liệu thống kê và biểu đồ                     | 24/11 - 01/12 | Phan Ngọc Thức                 |
|  7  | **Lập trình Backend Phân hệ 4:** API Lập lịch thu chi định kỳ, Background worker tự động hóa và thông báo                  | 24/11 - 01/12 | Phan Ngọc Thức                 |
|  8  | **Lập trình Backend Phân hệ 5:** Service kết nối Gemini AI, OCR xử lý hình ảnh hóa đơn cho Trợ lý Pumi                     | 24/11 - 01/12 | Trần Kim Hữu                   |
|  9  | **Tích hợp & Hoàn thiện:** Kết nối Frontend với API từng phân hệ, tối ưu UX (loading, toast, responsive) và chạy thử local | 01/12 - 04/12 | Tất cả thành viên              |

- **Thành phẩm cụ thể (Deliverables):**
  - Mã nguồn hoàn chỉnh của ứng dụng Web (Frontend UI React/Tailwind kết nối API Backend).
  - Bộ linh kiện giao diện tái sử dụng (Reusable UI Components) được cài đặt đồng nhất theo đúng bản vẽ thiết kế Figma.
  - Bộ cài đặt ứng dụng chạy được trên môi trường local (Web Client và Backend Server).
  - Lịch sử Git commit rõ ràng thể hiện đóng góp code thực tế của từng thành viên.
