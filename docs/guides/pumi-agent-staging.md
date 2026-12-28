# Triển khai Pumi Agent trên staging

## Chạy chung trên pumo-api-staging

Workflow Deploy Staging dùng target `pumi-staging` và tag `staging-<sha>`. Bật `api_only` khi chỉ cập nhật API. Target Docker mặc định vẫn chỉ có API .NET. Service Render giữ nguyên gói và chỉ mở cổng HTTP của API. Không cần tạo tài nguyên khác.

Image đọc `Pumi__GeminiKey` và `Pumi__GeminiModel` từ cấu hình Render hiện có. Tiến trình giám sát sinh token riêng từng lần khởi động và chỉ chuyển cho Agent các biến cần thiết. Agent nghe tại `127.0.0.1:8198`. Khi Agent sẵn sàng, API chạy cả ba thao tác nhận diện qua Python. Nếu một tiến trình thoát, tiến trình giám sát dừng tiến trình còn lại và thoát. Cấu hình bộ nhớ và OCR được ghi trong [hướng dẫn Agent](../../apps/pumi-agent/README.md).

Kiểm tra log `Pumi loopback ready`, mã commit tại `/health/ready` và xác nhận đường dẫn nội bộ không mở công khai. Các kiểm tra sức khỏe không gọi Gemini. Để trở lại adapter .NET, đặt `PUMI_COLOCATED=false` trên service rồi triển khai lại. Để khôi phục cả image, chọn bản deploy hoạt động trước đó trong Render. Không xóa hai biến Gemini.

### Kiểm tra sau khi cập nhật web

- Nhập câu hỏi về số dư với tên ví không tồn tại. Chọn ví từ danh sách gợi ý và kiểm tra tên cũ được thay thế. Ô nhập giữ tiêu điểm, chỉ tốn thêm lượt khi người dùng gửi lại.
- Thử cùng hóa đơn ở dạng PNG và JPEG lớn. Web kiểm tra giới hạn 5 MiB trước khi tối ưu. Với JPEG từ 256 KiB, tối đa 24 megapixel và cạnh dài trên 2048 px, trình duyệt hỗ trợ có thể thu nhỏ ảnh trước khi gửi. Giữ ảnh gốc khi hóa đơn quá hẹp, trình duyệt thiếu hỗ trợ, mã hóa thất bại hoặc ảnh mới không nhỏ hơn. Kiểm tra số tiền, ngày, nơi bán và loại giao dịch trước khi ghi sổ.
- So sánh thời gian tải lên ở cùng tốc độ mạng. Khi thử nhiều ảnh, ghi riêng số yêu cầu đồng thời, khoảng nghỉ giữa các đợt và đỉnh RAM của cả container. Nếu API trả 502, kiểm tra mã phản hồi phía Gemini trước khi kết luận là timeout. Trong thử nghiệm local, Gemini 429 cũng có thể dẫn đến 502. Không ghi khóa hoặc nội dung hóa đơn vào log.

## Kiểm tra Loop, Narrate và lập kế hoạch

Các cờ sau thuộc **API .NET**, mặc định tắt. Khởi động lại API sau khi thay đổi. Dùng cùng bản hợp đồng v1 ở hai tiến trình. Hai thao tác mới của Python là `/internal/v1/agent/step` và `/internal/v1/narrate`. Không đưa hai đường dẫn nội bộ này ra Internet.

| Biến                    | Hành vi khi bật                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Pumi__Agent__Loop`     | .NET cho phép Agent chọn công cụ có trong danh sách đọc dữ liệu. Kiểm tra timeout, lỗi giới hạn và fallback trước khi cho người dùng thật truy cập.       |
| `Pumi__Agent__Narrate`  | Diễn đạt lại câu mẫu đã che số. Giữ tắt khi đo chi phí của Loop. So sánh cả nhãn, ngày và số tiền với bản mẫu.                                            |
| `Pumi__Forecast`        | Bật dự báo trong câu trả lời và công cụ dự báo của Loop.                                                                                                  |
| `Pumi__ForecastNotices` | Bật tiến trình tạo cảnh báo từ 09 giờ Việt Nam và hai tùy chọn email. Độc lập với dự báo trong chat. Tắt cờ sẽ ẩn hai mục, giữ nguyên các giá trị đã lưu. |
| `Pumi__Visuals`         | Trả biểu đồ kèm các câu trả lời có dữ liệu phù hợp.                                                                                                       |
| `Pumi__Planning`        | Cho Loop đề xuất bảng chi tiêu chỉnh sửa được. Phải bật Loop. Kiểm tra sổ và ngân sách không thay đổi trước khi người dùng xác nhận.                      |
| `Pumi__Streak`          | Bật chuỗi ngày ghi sổ và công cụ tương ứng. Kiểm tra cả trường hợp hôm nay chưa có giao dịch.                                                             |

### Dữ liệu và khôi phục

1. Trước khi chạy image mới, sao lưu database và kiểm tra trên bản sao có tương tác cũ. Khi bật `Database__MigrateOnStartup`, API áp dụng migration ngay cả khi chưa bật các cờ.
2. Trong schema `pumi`, `20261227073519_AddInteractionConversation` thêm cột `ConversationId` có thể trống và chỉ mục theo người dùng, hội thoại, thời gian. `20261227075203_AddPumiPreferences` thêm bảng `preferences` cho tùy chọn cách trả lời. Kiểm tra lịch sử cũ vẫn đọc được, hai tài khoản không đọc được dữ liệu của nhau và một requestId không ghi hai lần.
3. Nếu có sự cố, tắt các cờ mới trước. Khi cần quay lại image cũ, ưu tiên giữ cột và bảng bổ sung để không mất thông tin. Chỉ hạ schema sau khi sao lưu và xác nhận chấp nhận mất tùy chọn cùng liên kết hội thoại. Hạ migration preferences trước, sau đó mới hạ migration conversation.
4. Khi gặp giới hạn Gemini, ưu tiên câu trả lời xác định từ dữ liệu đã đọc. Nếu không đủ dữ liệu, trả lỗi kỹ thuật kèm thời gian chờ. Kiểm tra lại lượt đã dùng trước và sau khi thử lại.

## Phương án Private Service riêng

Đây là phương án thay thế theo [kế hoạch tách Agent](pumi-python-migration-plan.md). Chạy Agent riêng với ba cờ tắt trước. GitHub Actions chỉ yêu cầu Render triển khai image. Kết quả job xanh chưa chứng minh bản mới đã chạy hoặc Gemini phản hồi đúng.

```mermaid
flowchart LR
  Web[React] --> API[API .NET trên Render]
  API --> DB[(PostgreSQL)]
  API -->|Cờ tắt| Old[Provider .NET hiện hữu]
  API -->|HTTPS 8000 và bearer| Agent[Render Private Service]
  Agent -->|HTTPS| Gemini
  Old -->|Khi có khóa| Gemini
```

## Chuẩn bị một lần

1. Sau khi review và merge các PR phụ thuộc, chọn [Pumi Agent checks](../../.github/workflows/pumi-agent.yml) trên `main`, chỉ bật `publish_image`. Ghi SHA và image GHCR đã kiểm tra. Xác nhận API staging đã chạy bản hỗ trợ Python qua `/health/ready` và còn đủ cấu hình Gemini .NET để rollback.
2. Dùng [Private Service](https://render.com/docs/private-services) cùng mạng và vùng với API staging. Xác nhận chi phí trước khi tạo. Chọn image `ghcr.io/kimhuu2486/pumi-agent:<sha>`, cấp quyền đọc package nếu cần. Dùng cổng 8000, Docker Command `/service/.venv/bin/python -m pumi.staging`. Lấy hostname nội bộ của dịch vụ, tuyệt đối không tạo public web service. Nếu cần cấp chứng chỉ sau khi lấy hostname, giữ dịch vụ dừng cho tới khi đủ cấu hình.
3. Dùng CA riêng cho Agent. Cấp chứng chỉ server ngắn hạn với DNS SAN khớp chính xác hostname nội bộ và EKU serverAuth. Mount [secret files](https://render.com/docs/configure-environment-variables) vào `/etc/secrets`. Agent nhận `server.pem` gồm leaf và intermediate, `server.key`, `ca.pem`. API chỉ nhận `ca.pem`. Khóa riêng CA ở ngoài cả hai dịch vụ. Bảo đảm UID 10001 đọc được file trên Agent.
4. Cấu hình các biến dưới đây trong Render. Chỉ cấp secret cần thiết. Tạo bearer ngẫu nhiên riêng cho staging từ tối thiểu 32 byte, không dùng khóa Gemini làm bearer. Dùng cùng model và hạn mức đã duyệt cho hai đường nhận diện.
5. Lưu [deploy hook](https://render.com/docs/deploy-hooks) riêng của Agent vào GitHub environment `staging` với tên `PUMI_RENDER_DEPLOY_HOOK_URL`. Giữ nguyên hook API. Những lần sau chọn `deploy_staging` trên `main` để build, test, publish và yêu cầu Render kéo image theo SHA. Không đặt cả hai dịch vụ trên cùng hook.

| Dịch vụ | Biến                                                                  | Giá trị                          |
| ------- | --------------------------------------------------------------------- | -------------------------------- |
| Agent   | `PUMI_TLS_HOST`                                                       | hostname nội bộ, không kèm port  |
| Agent   | `PUMI_SERVICE_TOKEN`, `PUMI_GEMINI_KEY`, `PUMI_GEMINI_MODEL`          | bearer, khóa và model            |
| API     | `Pumi__Agent__BaseUrl`                                                | `https://<hostname-nội-bộ>:8000` |
| API     | `Pumi__Agent__TrustedCaFile`                                          | `/etc/secrets/ca.pem`            |
| API     | `Pumi__Agent__ServiceToken`                                           | cùng bearer với Agent            |
| API     | `Pumi__Agent__Text`, `Pumi__Agent__Interpret`, `Pumi__Agent__Receipt` | cả ba là `false`                 |

## Xác minh và diễn tập

- Xác nhận đúng SHA và trạng thái Live trong Render. Trong shell Agent chạy `/service/.venv/bin/python -c 'from pumi.staging import probe; probe()'`. Từ mạng riêng của API chạy `curl --fail --cacert /etc/secrets/ca.pem "$Pumi__Agent__BaseUrl/health/ready"` nếu có curl. Kiểm tra POST không bearer tới `/internal/v1/recognize/text` trả 401. Không bỏ kiểm tra TLS. Readiness xác minh cấu hình và graph, không gọi Gemini.
- Chạy [đánh giá adapter](../../tests/pumi-eval/README.md) và [ma trận xuyên suốt](../../tests/pumi-live/README.md). Khi được duyệt, dùng riêng staging với tài khoản thử và bật từng cờ Text → Interpret → Receipt. Mỗi lần đổi cờ cần redeploy API. Các cờ áp dụng cho mọi tài khoản của deployment. Không bật trên staging dùng chung khi cần giới hạn theo nhóm. Không gửi bản sao dữ liệu người dùng cho hai provider.
- U502 thử tạo nháp văn bản, U503–U505 thử chat số dư, tổng chi và so sánh hai kỳ, U501 và U506 thử tải ảnh và camera. So khớp số liệu, quyền, thời hạn, quota và xác nhận nháp. API vẫn sở hữu mọi thao tác ghi. Ghi SHA, model, trạng thái cờ, P50/P95 giao diện, tỷ lệ lỗi, chi phí và kết quả vào hồ sơ thử nghiệm, loại bỏ dữ liệu tài khoản.
- Dừng nếu có sai số liệu, vượt quyền, ghi trùng, tăng lỗi hoặc dưới 95% kết quả trong 5 giây. Tắt các cờ và redeploy API với Gemini .NET cũ. Để request đang chạy kết thúc, kiểm tra trạng thái bằng requestId trước khi thử lại. Trên tài khoản thử, đọc usage, hỏi số dư và xác nhận một nháp Python sau rollback. Kiểm tra đúng một bút toán, không reset quota hay rollback DB. Có thể redeploy image Agent theo SHA cũ trong Render khi cờ đã tắt.
- Khi lỗi TLS, kiểm tra DNS SAN, quyền đọc file, hạn và chuỗi CA. CA riêng chỉ được tin cậy trong HTTP client của Agent. Không có tra cứu thu hồi trực tuyến cho CA riêng. Khi cần thu hồi, tắt cờ, thay CA và chứng chỉ, xoay bearer hai đầu, redeploy và kiểm tra lại trước khi bật.
