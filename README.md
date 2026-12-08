# NexusOMS Local

OMS standalone thu gọn từ Noxus-V3. React/Vite + ASP.NET Core 10 + SQLite. Không cần tài khoản, key, dịch vụ hoặc migration Supabase. Các tài khoản dưới đây là tài khoản local, không xác thực với dịch vụ bên ngoài.

## Chạy

Yêu cầu Node.js 22.12+ (hoặc 20.19+) và .NET SDK 10.

```powershell
cd 'E:\7 Project\prototypes\03-oms\Noxus-V3\frontend'
npm install
npm run dev:local
```

Mở http://127.0.0.1:5173. Script build API rồi chạy API tại 127.0.0.1:5080 và Vite tại 127.0.0.1:5173. Ctrl+C dừng cả hai. Cần mạng khi cài dependency lần đầu, sau đó ứng dụng hoạt động local. Không cần `.env`.

Nếu muốn chạy riêng hai terminal, chạy `npm run dev:api` và `npm run dev` từ `frontend/`.

## Đăng nhập local

Mật khẩu khởi tạo cho tất cả tài khoản: `LocalOms!2026`.

| Tài khoản | Quyền |
| --- | --- |
| admin | Vận hành, nhập catalog/tồn đầu, freeze/mở nguồn |
| ops | Nhập đơn, giữ tồn, ghi nhận chứng cứ, xử lý case |
| checker | Kiểm tra, phê duyệt độc lập, đối chiếu checkpoint |
| viewer | Chỉ xem/xuất trong shop được cấp quyền |
| shopb | Chỉ xem shop B, dùng kiểm tra cô lập dữ liệu |

Admin/ops/checker/viewer có scope ba shop mẫu TikTok, Shopee, Website. Mỗi màn hình chỉ đọc một shop. TikTok/Shopee/Website dùng bảng raw-state riêng. Ba shop mẫu dùng chung kho WH-DEMO, không tạo ba bộ tồn. Shop B thuộc pháp nhân/kho riêng.

Các tài khoản và shop là dữ liệu mẫu cho phát triển trên máy cá nhân. Không có đơn, SKU hoặc tồn được tạo ngầm. API chỉ bind loopback mặc định.

## Nhập dữ liệu lần đầu

Vào **Nhập dữ liệu**, chọn đúng shop rồi lần lượt preview và commit:

1. `frontend/public/samples/sku.csv`.
2. `frontend/public/samples/mapping.csv`.
3. `frontend/public/samples/opening_stock.csv` (chỉ khởi tạo một lần).
4. `frontend/public/samples/orders.csv`.

Mẫu lấy từ bộ tài liệu r2 và giữ nguyên ngày 16/11/2026. Chọn kỳ bao gồm ngày này. Tồn mẫu đã cũ hơn 24 giờ: sau khi đối chiếu, vào **Catalog & tồn tối thiểu** ghi nhận chứng cứ xác nhận số lượng không đổi trước khi giữ tồn. Không tự đổi ngày mẫu để giả làm dữ liệu mới.

CSV là mẫu trao đổi nội bộ, không phải adapter đọc trực tiếp file xuất gốc từ sàn. Có thể nhập tay đơn nhiều dòng qua cùng bước preview/commit. Tiền là số nguyên VND; `netMinor` là thành tiền dòng, không nhân số lượng lần nữa. Qty nhận decimal. Timestamp CSV là UTC kết thúc `Z`. Kỳ nhập/báo cáo dùng khoảng `[từ, đến)`.

Preview và commit kiểm tra lại cùng quy tắc. Accepted/duplicate/rejected/pending tính trên dòng CSV. Toàn bộ dòng của một đơn phải hợp lệ mới tạo đơn. Thiếu mapping hoặc unknown state giữ pending. Khi sửa, chọn batch gốc và giữ sourceOrderId/sourceLineId; dữ liệu gốc không bị ghi đè. Cùng định danh đơn nhưng nội dung/revision khác chuyển case, không tự sửa đơn lịch sử.

Định danh đơn: pháp nhân + kênh + shop + sourceOrderId (shop local cố định pháp nhân/kênh). Mapping trên đơn chụp theo phiên bản có hiệu lực tại `orderAt`.

## Luồng vận hành

- Mở đơn → Giữ tồn toàn bộ đơn → Phát lệnh kho → Xuất CSV lệnh kho. Xuất lại giữ nguyên releaseId/version và người phê duyệt gốc.
- Ghi nhận kết quả từ nguồn/kho bằng chứng cứ: PACKED → HANDED_OVER (tài xế nhận) → DELIVERED (khách nhận). Đây là ghi nhận kết quả, không phải thực thi các nghiệp vụ WMS.
- Yêu cầu hủy chỉ mở pending case. Khi hủy đã hiệu lực nguồn, nếu phát lệnh kho thì phải có ACK giữ kiện trước khi giải phóng reservation. Sau giao tài xế chuyển chờ hàng quay về.
- Refund chỉ đổi kết quả tiền, không cộng tồn. RETURN_RECEIVED vào tồn chưa bán được; QC_PASSED rồi PUT_AWAY mới tăng tồn bán được.
- Case: phân công → chờ ngoài/đề xuất → người khác phê duyệt → kết quả xác minh → đóng. Gửi ticket không đủ đóng case.
- Settings: admin freeze → checker đối chiếu reservation và ghi checkpoint → admin mở lại local. Freeze áp dụng toàn bộ local store. Chưa hỗ trợ cutover sang nguồn connected.

Ngưỡng **24 giờ cho snapshot**, **30 phút cho giữ tồn prepay** và **hạn nội bộ +24 giờ sau đặt đơn** là giá trị prototype, chưa phải SLA/policy được shop phê duyệt. Expire reservation cần xác minh Unpaid và chưa phát lệnh kho, không tự release khi trạng thái tiền còn Unknown.

## Dữ liệu và kiến trúc

- SQLite: `backend/data/nexus-oms.db`; session keys trong `backend/data/keys`. Các đường dẫn này được Git ignore.
- Một aggregate JSON trong SQLite, ghi bằng giao dịch immediate để serialize các thay đổi đơn/tồn/journal/outbox. Phù hợp dữ liệu nhỏ trên máy local. Cần chuẩn hóa bảng, migration và đo tải trước khi tăng quy mô.
- Mọi mutation nghiệp vụ có expectedVersion và requestId chống ghi đè/retry trùng. Commit batch có tính idempotent theo batch. Sự kiện nguồn cũ vẫn có receipt và quyết định Stale/Conflict/Defer.
- Local outbox và audit được ghi cùng giao dịch với thay đổi nghiệp vụ. `LocalRecorded` không có nghĩa đã giao tới dịch vụ ngoài; lệnh kho có PendingExport/Exported.
- Session cookie HttpOnly/SameSite và header X-Nexus-Request cho mutation. API kiểm scope shop và vai trò; không chỉ ẩn nút phía frontend.
- Báo cáo theo thời điểm đặt đơn, grain order, phạm vi shop và bộ lọc rõ. CSV/XLSX có timezone, snapshot, phiên bản định nghĩa. Excel giữ ID dạng text, tiền dạng số. Thiếu nguồn không được hiển thị là đã đủ dữ liệu.

## Kiểm tra

```powershell
cd frontend
npm run typecheck
npm run lint
npm run build
npm run test:api
```

## Chạy bằng container

Từ thư mục gốc, chạy `docker compose up --build`. Frontend được phục vụ tại `http://127.0.0.1:5173`, API chỉ được công bố cục bộ tại `http://127.0.0.1:5080`, và dữ liệu SQLite nằm trong volume `oms-data`. Cấu trúc triển khai tách rõ `frontend/` và `backend/`; reverse proxy của frontend chuyển `/api` vào backend cùng origin.

## Thử bàn giao OMS–WMS

Chạy hai API trên máy cục bộ, dùng cơ sở dữ liệu thử riêng. Trong WMS, cấu hình `OmsIntegration__WarehouseId=WH-DEMO` và `OmsIntegration__Token` bằng token thử riêng. Trong OMS, cấu hình `Wms__BaseUrl=http://127.0.0.1:5118`, đặt cùng token tại `Wms__Token` và chọn vị trí bằng `Wms__DefaultLocation` hoặc `Wms__Locations__<SKU>`. Giá trị URL HTTP chỉ được phép trên loopback.

Tạo đơn có SKU đã được khai báo ở hai hệ thống rồi giữ tồn, phát lệnh và chọn **Gửi lệnh sang WMS**. Sau khi kho đóng gói hoặc bàn giao, dùng **Đồng bộ trạng thái WMS** trên đơn. Gửi lại dùng cùng mã và vị trí đã lưu. WMS là nguồn chứng cứ vật lý, còn số tồn OMS trong bản thử nghiệm vẫn là bản chiếu cục bộ được cập nhật từ kết quả đó. Kho cần đủ tồn cho toàn bộ lệnh. Đơn nhiều dòng chỉ tiến tới mốc đóng gói hoặc bàn giao khi mọi dòng đạt mốc tương ứng.

Phạm vi gửi lệnh hiện tại là số lượng EA nguyên, không cần serial. Phê duyệt hủy vẫn theo nguồn đơn. Để ghi ACK bằng chứng cứ WMS, các phiếu liên kết phải được WMS hủy trước bàn giao. Đơn đã yêu cầu gửi nhưng chưa rõ WMS đã nhận cần xác minh và gửi lại cùng mã. Tự động nhận kết quả, bàn giao một phần, hoàn từng dòng và tích hợp Finance chưa nằm trong luồng này.

Kiểm thử API tự mở cổng 5081, tạo DB riêng trong `.test-data`, dừng tiến trình sau kiểm tra. Không thay đổi DB đang dùng ở cổng 5080. Bao gồm nhập/chống trùng, reserve đồng thời, concurrency version, refund, return/QC, quyền shop, phê duyệt và dữ liệu sau restart.

## Phạm vi còn lại

Đây là bản local theo Must-have và luồng standalone, không phải chứng nhận đáp ứng toàn bộ 50 BR hoặc UAT tích hợp. Xem `docs/LOCAL_SCOPE.md` để biết phần giữ, bỏ và giới hạn. Các tài liệu release/security cũ trong `docs` mô tả phiên bản Supabase trước đây; không phải kết quả kiểm thử của bản local.
