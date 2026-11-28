# Phạm vi OMS local

Nguồn phạm vi: `E:\7 Project\docs\NexusOMS_6_Phan_He_Build (4)\03_OMS.xlsx`, các tab Man hinh, MoSCoW build, Ho so product, BR OMS, UAT r2; cùng samples và quy tắc quyền ghi r2. Không sửa bộ tài liệu nguồn.

## Đối chiếu màn hình

| Đặc tả | Bản local |
| --- | --- |
| OMS-01 danh sách/nhập đơn | Đơn hàng, nhập tay/CSV; raw state/revision và trạng thái nội bộ riêng |
| OMS-02 chi tiết đơn/kiện | Dialog chi tiết, snapshot dòng/mapping, reservation, lệnh kho, timeline, trạng thái tiền riêng |
| OMS-03 hủy/ngoại lệ | Pending request, nguồn xác nhận hủy, kho ACK, hàng quay về; version chống xung đột |
| OMS-04 chờ mapping/phân bổ | Batch pending và hàng chờ phân bổ; Inventory Lite một kho, reserve toàn bộ dòng |
| OMS-05 nhập/batch | Scope/kỳ, checksum, preview/commit, 4 phân loại, xuất lỗi, batch gốc |
| OMS-06 hồ sơ ngoại lệ | Owner/hạn/chứng cứ/đề xuất/phê duyệt/kết quả xác minh/đóng, lịch sử append-only qua API |
| OMS-07 cấu hình/nguồn | Local authority, freeze/checkpoint/reconcile/unfreeze, audit/outbox cục bộ |
| OMS-08 báo cáo | Scope một shop, kỳ theo orderAt, grain order, thiếu nguồn, metadata và CSV/XLSX |

## Tính năng và giới hạn

| Tính năng | Hiện thực trong local | Giới hạn |
| --- | --- | --- |
| F01 tiếp nhận | CSV chuẩn và nhập tay; replay, conflict, pending, batch gốc | Chưa có adapter raw CSV từng sàn, mapping cột tùy chọn hoặc live API |
| F02 ATP/reservation | Một authority local, transaction nhiều dòng, retry, TTL có kiểm chứng | Không phải HTTP contract H14 đầy đủ; chưa có điều chỉnh qty đã reserve hoặc cutover WMS |
| F03 trạng thái/hủy | Source receipt và version, không kéo lùi projection vật lý; ACK hủy, giao thất bại/hoàn | Ghi nhận chứng cứ toàn bộ kiện; chưa hỗ trợ giao/hoàn một phần, nhiều kiện hoặc serial evidence từng dòng |
| F05 outbox/idempotency/bù trừ | Order/stock/journal/outbox cùng transaction; rollback nếu lỗi, release một lần | Chưa có external consumer/worker/retry queue hoặc compensation phân tán |
| F06 sự kiện/thời gian | ID, actor/source, occurredAt/recordedAt, version, correlation, receipt decision | Chưa tích hợp schema H01–H14 end-to-end hoặc worker xử lý defer |
| F04/F07/F08/F09/F10/F11 | Chỉ phần nền bắt buộc: snapshot mapping/dòng, scope, báo cáo cơ bản | Routing nâng cao, live backfill/rate limit, fraud policy, mô phỏng và analytics nâng cao ở backlog |

## Loại khỏi runtime

- Procurement: purchase order và cam kết nhà cung cấp.
- PIM đầy đủ: BOM/bundle và quản trị danh mục nâng cao. Chỉ giữ catalog/mapping local tối thiểu.
- WMS/RMA đầy đủ: bins, transfers, lots/serial, waves/picking, thao tác kho chuyên sâu. OMS chỉ ghi nhận chứng cứ cần cho đơn/tồn local.
- Finance: journal kép, đối soát phí, margin circuit breaker, ngân hàng.
- CRM/RFM/loyalty và AI phân tích khiếu nại.
- Kết nối trực tiếp sàn, màn hình bật/tắt connected giả lập, automation builder, webhook manager, chaos simulator và SaaS tenant invitations.
- SDK/client/migrations Supabase cũ và dist đã build trước đây.

## Khoảng trống cần giữ rõ khi nghiệm thu

- Địa chỉ/giá/voucher/thuế hợp đồng và buyer/recipient party snapshot đầy đủ chưa có trong mẫu CSV đơn chuẩn. Bản này giữ SKU/mapping/qty/netMinor và raw batch; chưa nhận là hoàn thành OMS-BR003/F10.
- Chưa có thay đổi số lượng sau reserve, xử lý split, release từng phần (BR042/043) hoặc chỉnh tồn bằng phiếu có duyệt. Các thao tác này không được mở bằng sửa trực tiếp dữ liệu.
- Chưa có cutover Local → Connected, drain external queue, chuyển ID/reservation hoặc rollback nguồn. Không có nút giả vờ kết nối.
- Chưa có dữ liệu thật, baseline KPI, SLA shop được duyệt, nghiệm thu shop hoặc kiểm tra tải/sao lưu/phục hồi sản xuất.
- Nhật ký được bảo vệ qua API, không chống sửa trực tiếp file SQLite bởi chủ máy. Không giữ tuyên bố SHA-256 audit bất biến của bản cũ.
- DB aggregate là lựa chọn thu gọn cho local. Chưa có migration schema versioned hoặc hỗ trợ nhiều bản server khác schema.
- Không tự xem các kiểm tra API local là UAT hoàn tất các tích hợp Hxx. Kết quả kiểm tra hiện tại nằm ở script và bản ghi thay đổi, không dùng kết quả audit Supabase cũ.
