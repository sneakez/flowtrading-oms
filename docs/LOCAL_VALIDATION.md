# Kiểm tra bản local — 28/11/2026

Đã chạy trên Windows, Node 24.11.1, .NET SDK 10.0.402.

| Kiểm tra | Kết quả |
| --- | --- |
| TypeScript `npm run typecheck` | Pass |
| ESLint `npm run lint` | Pass, không warning |
| Frontend `npm run build` | Pass |
| Backend build kèm NuGet audit | Pass, không warning/error |
| `npm run test:api` | 45 kiểm tra HTTP pass, DB biệt lập, không sửa dữ liệu vận hành |
| Excel export | OOXML ZIP; XML hợp lệ, hai sheet Orders/Metadata, money dạng số, metadata và không có formula |
| Trình duyệt | Đã xác nhận đăng nhập local, điều hướng bảy nhóm, bố cục danh sách trống và form nhập |

Kiểm tra API có concurrency HTTP thực tế: hai đơn tranh ATP=1 chỉ một reserve thành công. Có kiểm tra idempotent/retry, version conflict, multi-line atomicity, scope shop, quyền vai trò, cùng ID khác kênh, refund không tăng tồn, hàng về/QC/put-away, hủy cần ACK kho, phê duyệt độc lập, freeze/checkpoint và dữ liệu sau restart.

Phiên browser không còn khả dụng khi tiếp tục lượt làm việc. Chưa xác nhận end-to-end preview/commit và nhập tay qua browser, giao diện mobile, thao tác bàn phím toàn bộ dialog, hoặc mở workbook bằng Microsoft Excel thật. Kiểm tra HTTP không thay thế các kiểm tra này.

Không nghiệm thu tích hợp sàn/WMS/H14 đầy đủ, toàn bộ 50 BR, dữ liệu thật, policy/SLA shop hoặc tải sản xuất. Xem LOCAL_SCOPE.md.
