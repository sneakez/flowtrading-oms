# Triển khai độc lập Noxus OMS

## Cấu hình

- Cấp cấu hình backend qua `APP_CONFIG_ENV_FILE`, mặc định `.env.production.local` đã được bỏ qua trong Git. Khi triển khai qua công cụ quản lý container, cấp các khóa tương đương từ kho bí mật.
- Tài khoản và phạm vi ban đầu cần `OmsShops__0__Id`, `OmsShops__0__Name`, `OmsShops__0__Channel`, `OmsShops__0__LegalEntityId`, `OmsShops__0__WarehouseId`, `OmsUsers__0__Id`, `OmsUsers__0__Name`, `OmsUsers__0__Role=admin`, `OmsUsers__0__ShopIds__0`, `OmsUsers__0__PasswordHash`. Tăng chỉ số `__0__` để bổ sung tài khoản.
- `PasswordHash` dùng định dạng ASP.NET Core Identity PasswordHasher V3. Tạo hash bằng `new PasswordHasher<string>().HashPassword(username, password)` trong một công cụ nội bộ có nhập mật khẩu ẩn. Chỉ cấp hash qua cấu hình backend.
- Đặt `APP_TLS_CERT_FILE` trỏ tới chứng chỉ backend PKCS12 trên host. Cấp `Kestrel__Certificates__Default__Password` trong cấu hình backend. Đặt reverse proxy HTTPS chuyển `/api/` tới cổng TLS backend `5408` và các tuyến khác tới frontend. Giữ nguyên host công khai khi proxy và xác minh chứng chỉ backend. Cả hai cổng bind loopback mặc định.
- Dùng một replica backend với volume bền vững `/app/data`. Lưu cùng volume cả dữ liệu và khóa phiên. Sao lưu trước khi cập nhật, và khôi phục thử vào volume riêng. Nếu sao lưu ở mức file, dừng backend trước khi sao chép toàn bộ volume để giữ nhất quán các file SQLite.

```powershell
docker compose -f docker-compose.yml -f compose.production.yaml config --quiet
docker compose -f docker-compose.yml -f compose.production.yaml up -d --build --wait
docker compose -f docker-compose.yml -f compose.production.yaml ps
```

## Nghiệm thu

Kiểm tra endpoint backend `/api/health` trả 200. Mở frontend qua HTTPS. Kiểm tra đăng nhập thành công với tài khoản đã cấp, đăng nhập sai bị từ chối, và dữ liệu vẫn còn sau khi khởi động lại backend.

Dùng volume mới cho cấu hình shop mới. `OmsUsers__0__ShopIds__0` phải khớp ID shop. Nhập danh mục mẫu thử, mapping, tồn đầu kỳ và đơn. Xác nhận giữ tồn và xuất bàn giao trong OMS.

## Phần cần cấu hình thêm

Kết nối WMS chỉ bật sau khi cấp URL HTTPS và token riêng.

Để nhận mapping đã duyệt từ PIM, cấp `PimIntegration__Enabled=true`, `PimIntegration__Token`, `PimIntegration__SourceLegalEntityId`, `PimIntegration__SourceShopId` và `PimIntegration__TargetShopId`. Shop đích phải có kênh tương ứng trong OMS. Chỉ forward `/internal/contracts/H03/events` trong mạng tích hợp. OMS sẽ đồng bộ mã SKU, phiên bản và thời hạn của mapping; những shop chưa bật tích hợp vẫn dùng luồng nhập CSV.
