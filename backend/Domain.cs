using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace NexusOms;

public static class Domain
{
    public static string Now() => DateTimeOffset.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ");
    public static string Hash(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    public static bool Utc(string value) => value.EndsWith('Z') && DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
    public static void Require(bool condition, string message, int status = 400) { if (!condition) throw new ApiError(status, message); }
    public static void Role(LocalUser user, params string[] roles) => Require(roles.Contains(user.Role), "Vai trò không được phép thực hiện thao tác.", 403);
    public static Shop Scope(State state, LocalUser user, string shopId)
    {
        Require(user.ShopIds.Contains(shopId), "Không có quyền truy cập shop.", 403);
        return state.Shops.Find(s => s.Id == shopId) ?? throw new ApiError(404, "Không có shop.");
    }
    public static JsonElement Once<T>(State state, LocalUser user, string shopId, string operation, string requestId, T input, Func<object> perform)
    {
        Require(requestId.Length is >= 8 and <= 100, "requestId phải có 8–100 ký tự.");
        string key = string.Join(':', user.Id, shopId, operation, requestId);
        string fingerprint = Hash(JsonSerializer.Serialize(input, Store.Json));
        var existing = state.Commands.Find(c => c.Key == key);
        if (existing != null) { Require(existing.Fingerprint == fingerprint, "Conflict: requestId đã dùng với nội dung khác.", 409); return existing.Result; }
        var result = JsonSerializer.SerializeToElement(perform(), Store.Json);
        state.Commands.Add(new(key, fingerprint, result));
        return result;
    }
    public static void Log(State s, string shop, string aggregate, string type, string actor, string source,
        string decision, string correlation, string evidence = "", string occurredAt = "", int version = 0) =>
        s.Events.Add(new(Guid.NewGuid().ToString("N"), shop, aggregate, type, actor, source,
            occurredAt.Length > 0 ? occurredAt : Now(), Now(), version, correlation, decision, evidence));
    public static void Emit(State s, Order o, string type, string correlation) =>
        s.Outbox.Add(new(Guid.NewGuid().ToString("N"), o.ShopId, o.Id, type, Now(), type == "FulfillmentReleased" ? "PendingExport" : "LocalRecorded", correlation));
    public static Case OpenCase(State s, string shop, string orderId, string batchId, string reason, string owner)
    {
        var existing = s.Cases.Find(c => c.ShopId == shop && c.OrderId == orderId && c.BatchId == batchId && c.Reason == reason && c.Status != "Closed");
        if (existing != null) return existing;
        var item = new Case { ShopId = shop, OrderId = orderId, BatchId = batchId, Reason = reason, Owner = owner };
        s.Cases.Add(item);
        return item;
    }
    public static string NormalState(string channel, string raw) => (channel, raw) switch
    {
        ("TIKTOK", "AWAITING_SHIPMENT") or ("SHOPEE", "READY_TO_SHIP") or ("WEBSITE", "PLACED") => "Ready",
        ("TIKTOK", "ON_HOLD") or ("SHOPEE", "UNPAID") or ("WEBSITE", "AWAITING_PAYMENT") => "PaymentHold",
        ("TIKTOK", "CANCELLED") or ("SHOPEE", "CANCELLED") or ("WEBSITE", "CANCELLED") => "Cancelled",
        ("TIKTOK", "IN_TRANSIT") or ("SHOPEE", "SHIPPED") or ("WEBSITE", "SHIPPED") => "InTransit",
        ("TIKTOK", "DELIVERED") or ("TIKTOK", "COMPLETED") or ("SHOPEE", "COMPLETED") or ("WEBSITE", "DELIVERED") => "Delivered",
        _ => "Unknown"
    };
    private static void Version(int actual, int expected) => Require(actual == expected, "Conflict: dữ liệu đã thay đổi. Tải lại trước khi thao tác.", 409);
    private static void ReleaseReservation(State s, Order o, LocalUser user, string reference)
    {
        if (o.ReservationState != "Active") return;
        var shop = s.Shops.Single(x => x.Id == o.ShopId);
        foreach (var line in o.Lines.GroupBy(l => l.SkuId))
        {
            var stock = s.Stocks.Single(x => x.WarehouseId == shop.WarehouseId && x.SkuId == line.Key);
            Require(stock.Reserved >= line.Sum(l => l.Qty), "Reservation không khớp sổ tồn.", 409);
            stock.Reserved -= line.Sum(l => l.Qty);
            s.StockEntries.Add(new(Guid.NewGuid().ToString("N"), o.ShopId, o.Id, line.Key, "RELEASE", line.Sum(l => l.Qty), user.Id, Now(), reference));
        }
        o.ReservationState = "Released";
    }
    public static Order OrderAction(State s, LocalUser user, Shop shop, Order o, ActionRequest req)
    {
        Role(user, "admin", "ops", "checker");
        Require(!s.Settings.Frozen, "Nguồn local đang freeze.", 409);
        Version(o.Version, req.ExpectedVersion);
        string decision = "Applied";
        if (req.OccurredAt.Length > 0)
            Require(Utc(req.OccurredAt) && DateTimeOffset.Parse(req.OccurredAt) <= DateTimeOffset.UtcNow.AddMinutes(5), "Thời điểm nghiệp vụ phải là UTC và không ở tương lai.");
        switch (req.Action)
        {
            case "RESERVE":
                Require(o.Status is "Ready" or "AllocationHold" && !o.CancelPending, "Đơn chưa đủ điều kiện giữ tồn.", 409);
                if (o.ReservationState == "Active") break;
                Require(o.ReservationState == "None", "Reservation đã kết thúc; cần hồ sơ điều chỉnh.", 409);
                string? hold = null;
                foreach (var group in o.Lines.GroupBy(l => l.SkuId).OrderBy(g => g.Key))
                {
                    var stock = s.Stocks.Find(x => x.WarehouseId == shop.WarehouseId && x.SkuId == group.Key);
                    if (stock == null || stock.Atp < group.Sum(l => l.Qty)) hold = "Thiếu tồn: " + group.Key;
                    else if (DateTimeOffset.UtcNow - DateTimeOffset.Parse(stock.SnapshotAt) > TimeSpan.FromHours(24)) hold = "Snapshot tồn quá 24 giờ; cần xác minh nguồn";
                }
                if (hold != null)
                {
                    o.Status = "AllocationHold"; o.HoldReason = hold;
                    OpenCase(s, shop.Id, o.Id, "", hold, user.Id); decision = "Hold";
                    break;
                }
                foreach (var group in o.Lines.GroupBy(l => l.SkuId))
                {
                    s.Stocks.Single(x => x.WarehouseId == shop.WarehouseId && x.SkuId == group.Key).Reserved += group.Sum(l => l.Qty);
                    s.StockEntries.Add(new(Guid.NewGuid().ToString("N"), shop.Id, o.Id, group.Key, "RESERVE", group.Sum(l => l.Qty), user.Id, Now(), req.RequestId));
                }
                o.ReservationId = Guid.NewGuid().ToString("N"); o.ReservationState = "Active";
                o.ReservationExpiresAt = req.Prepay ? DateTimeOffset.UtcNow.AddMinutes(30).ToString("O") : null;
                o.Status = "Reserved"; o.HoldReason = "";
                break;
            case "RELEASE_FULFILLMENT":
                Require(o.Status == "Reserved" && o.ReservationState == "Active" && !o.CancelPending, "Cần reservation active và không có yêu cầu hủy.", 409);
                Require(o.ReservationExpiresAt == null || DateTimeOffset.Parse(o.ReservationExpiresAt) > DateTimeOffset.UtcNow, "Reservation đã hết hạn; xác minh thanh toán trước.", 409);
                o.ReleaseId = Guid.NewGuid().ToString("N"); o.ReleaseVersion = o.Version + 1;
                o.ReleasedBy = user.Id;
                o.Status = "Released"; o.PackageState = "RELEASED";
                Emit(s, o, "FulfillmentReleased", req.RequestId);
                break;
            case "REQUEST_CANCEL":
                Require(o.Status != "Cancelled" && !o.CancelPending, "Đơn đã hủy hoặc đang chờ kết quả hủy.", 409);
                Require(req.Reason.Trim().Length > 0, "Cần lý do hủy.");
                o.CancelPending = true; o.HoldAcknowledged = false;
                OpenCase(s, shop.Id, o.Id, "", "Yêu cầu hủy: " + req.Reason, user.Id);
                Emit(s, o, o.ReleaseId.Length > 0 ? "WarehouseHoldRequested" : "CancellationRequested", req.RequestId);
                break;
            case "SOURCE_EVENT":
                Require(Utc(req.OccurredAt) && req.SourceRevision > 0 && req.Evidence.Trim().Length > 0 && req.SourceState.Length > 0, "Cần revision, thời điểm UTC, trạng thái nguồn và chứng cứ.");
                if (req.SourceRevision <= o.SourceRevision)
                {
                    decision = req.SourceRevision == o.SourceRevision && req.SourceState != o.SourceState ? "Conflict" : "Stale";
                    if (decision == "Conflict") OpenCase(s, shop.Id, o.Id, "", "Cùng revision khác trạng thái nguồn", user.Id);
                    break;
                }
                var normal = NormalState(shop.Channel, req.SourceState);
                if (normal == "Unknown")
                {
                    decision = "Defer";
                    OpenCase(s, shop.Id, o.Id, "", "Unknown source state: " + req.SourceState, user.Id);
                    break;
                }
                o.SourceRevision = req.SourceRevision; o.SourceState = req.SourceState;
                if (normal == "Cancelled")
                {
                    o.CancelPending = true;
                    if (o.PackageState is "HANDED_OVER" or "DELIVERED" or "RETURN_RECEIVED" or "QC_PASSED")
                    {
                        o.Status = "ReturnExpected";
                        OpenCase(s, shop.Id, o.Id, "", "Hủy sau giao tài xế: chờ xác nhận hàng quay về", user.Id);
                    }
                    else if (o.ReleaseId.Length > 0 && !o.HoldAcknowledged)
                    {
                        decision = "Defer";
                        OpenCase(s, shop.Id, o.Id, "", "Hủy hiệu lực nguồn nhưng kho chưa ACK dừng xuất", user.Id);
                        Emit(s, o, "WarehouseHoldRequested", req.RequestId);
                    }
                    else { ReleaseReservation(s, o, user, req.RequestId); o.Status = "Cancelled"; o.CancelPending = false; }
                }
                else if (normal == "Ready" && o.Status == "PaymentHold") o.Status = "Ready";
                // A source projection never invents a physical handover or regresses the local workflow.
                break;
            case "PAYMENT_RESULT":
                Require(req.PaymentState is "Paid" or "Unpaid" or "Refunded", "Trạng thái tiền không hợp lệ.");
                Require(req.Evidence.Trim().Length > 0 && Utc(req.OccurredAt), "Cần chứng cứ và thời điểm kết quả nguồn.");
                o.PaymentState = req.PaymentState;
                break;
            case "EXPIRE_RESERVATION":
                Require(o.ReservationExpiresAt != null && DateTimeOffset.Parse(o.ReservationExpiresAt) <= DateTimeOffset.UtcNow, "Reservation chưa hết hạn.", 409);
                Require(o.PaymentState == "Unpaid" && o.ReleaseId.Length == 0 && req.Evidence.Trim().Length > 0, "Cần xác minh chưa thanh toán và chưa phát lệnh kho.", 409);
                ReleaseReservation(s, o, user, req.RequestId); o.Status = "PaymentHold";
                break;
            case "HOLD_ACK":
                PhysicalEvidence(req);
                Require(o.CancelPending && o.ReleaseId.Length > 0 && o.PackageState is "RELEASED" or "PACKED", "Không thể ACK sau giao tài xế.", 409);
                o.HoldAcknowledged = true;
                if (NormalState(shop.Channel, o.SourceState) == "Cancelled") { ReleaseReservation(s, o, user, req.RequestId); o.Status = "Cancelled"; o.CancelPending = false; }
                break;
            case "PACKED":
                PhysicalEvidence(req);
                Require(o.PackageState == "RELEASED" && !o.HoldAcknowledged && o.Status != "Cancelled", "Chỉ ghi nhận đóng kiện sau phát lệnh kho.", 409);
                o.PackageState = "PACKED";
                break;
            case "HANDED_OVER":
                PhysicalEvidence(req);
                Require(o.PackageState == "PACKED" && o.ReservationState == "Active" && !o.HoldAcknowledged && o.Status != "Cancelled", "Kiện chưa đóng hoặc kho đã ACK giữ kiện.", 409);
                foreach (var group in o.Lines.GroupBy(l => l.SkuId))
                {
                    var stock = s.Stocks.Single(x => x.WarehouseId == shop.WarehouseId && x.SkuId == group.Key);
                    decimal qty = group.Sum(l => l.Qty);
                    Require(stock.SellablePhysical >= qty && stock.Reserved >= qty, "Sổ tồn không khớp reservation.", 409);
                    stock.SellablePhysical -= qty; stock.Reserved -= qty;
                    s.StockEntries.Add(new(Guid.NewGuid().ToString("N"), shop.Id, o.Id, group.Key, "HANDOVER", qty, user.Id, Now(), req.RequestId));
                }
                o.ReservationState = "Consumed"; o.PackageState = "HANDED_OVER";
                o.Status = o.CancelPending ? "ReturnExpected" : "InTransit";
                break;
            case "DELIVERED":
                PhysicalEvidence(req);
                Require(o.PackageState == "HANDED_OVER", "Cần mốc tài xế đã nhận kiện.", 409);
                o.PackageState = "DELIVERED"; o.Status = "Delivered";
                break;
            case "DELIVERY_FAILED":
                PhysicalEvidence(req);
                Require(o.PackageState == "HANDED_OVER", "Chưa giao tài xế.", 409);
                o.Status = "ReturnExpected";
                OpenCase(s, shop.Id, o.Id, "", "Giao thất bại; chờ hàng quay về", user.Id);
                break;
            case "RETURN_RECEIVED":
                PhysicalEvidence(req);
                Require(o.PackageState is "HANDED_OVER" or "DELIVERED" && o.Status == "ReturnExpected", "Cần hồ sơ hàng quay về sau giao.", 409);
                o.PackageState = "RETURN_RECEIVED";
                foreach (var group in o.Lines.GroupBy(l => l.SkuId))
                    s.Stocks.Single(x => x.WarehouseId == shop.WarehouseId && x.SkuId == group.Key).NonSellablePhysical += group.Sum(l => l.Qty);
                break;
            case "QC_PASSED":
                PhysicalEvidence(req); Require(o.PackageState == "RETURN_RECEIVED", "Kho chưa xác nhận nhận lại.", 409);
                o.PackageState = "QC_PASSED";
                break;
            case "PUT_AWAY":
                PhysicalEvidence(req); Require(o.PackageState == "QC_PASSED", "Hàng chưa QC đạt.", 409);
                foreach (var group in o.Lines.GroupBy(l => l.SkuId))
                {
                    var stock = s.Stocks.Single(x => x.WarehouseId == shop.WarehouseId && x.SkuId == group.Key);
                    decimal qty = group.Sum(l => l.Qty);
                    Require(stock.NonSellablePhysical >= qty, "Tồn chờ QC không khớp.", 409);
                    stock.NonSellablePhysical -= qty; stock.SellablePhysical += qty;
                    s.StockEntries.Add(new(Guid.NewGuid().ToString("N"), shop.Id, o.Id, group.Key, "RETURN_PUT_AWAY", qty, user.Id, Now(), req.RequestId));
                }
                o.PackageState = "PUT_AWAY"; o.Status = "Returned";
                break;
            default: throw new ApiError(400, "Thao tác không được hỗ trợ.");
        }
        if (decision is not ("Stale" or "Conflict") && (decision != "Defer" || req.SourceRevision == o.SourceRevision)) o.Version++;
        var receipt = req.Action == "SOURCE_EVENT"
            ? JsonSerializer.Serialize(new { req.SourceState, req.SourceRevision, req.Evidence }, Store.Json) : req.Evidence;
        Log(s, shop.Id, o.Id, req.Action, user.Id, "ManualEvidence", decision, req.RequestId, receipt, req.OccurredAt, o.Version);
        if (decision == "Applied") Emit(s, o, req.Action, req.RequestId);
        return o;
    }
    private static void PhysicalEvidence(ActionRequest req) => Require(req.Evidence.Trim().Length > 0 && Utc(req.OccurredAt), "Ghi nhận kết quả kho cần chứng cứ và thời điểm UTC.");
    public static Case CaseAction(State s, LocalUser user, Case item, CaseRequest req)
    {
        Role(user, "admin", "ops", "checker"); Version(item.Version, req.ExpectedVersion);
        Require(item.Status != "Closed", "Hồ sơ đã đóng; tạo hồ sơ điều chỉnh mới.", 409);
        switch (req.Action)
        {
            case "ASSIGN":
                Require(s.Users.Any(u => u.Id == req.Owner && u.ShopIds.Contains(item.ShopId) && u.Role != "viewer"), "Owner không có quyền trong shop.");
                Require(Utc(req.DueAt), "Cần hạn xử lý UTC.");
                item.Owner = req.Owner; item.DueAt = req.DueAt; item.Status = "InProgress"; break;
            case "WAIT_EXTERNAL":
                Require(req.Evidence.Trim().Length > 0, "Cần mã ticket/chứng cứ gửi yêu cầu.");
                item.Evidence = req.Evidence; item.Status = "WaitingExternal"; break;
            case "PROPOSE":
                Require(req.Evidence.Trim().Length > 0 && req.ProposedAction.Trim().Length > 0, "Cần chứng cứ và hành động đề xuất.");
                item.Evidence = req.Evidence; item.ProposedAction = req.ProposedAction; item.ProposedBy = user.Id; item.Status = "PendingApproval"; item.ApprovedBy = ""; break;
            case "APPROVE":
                Role(user, "admin", "checker"); Require(item.Status == "PendingApproval" && item.Owner != user.Id && item.ProposedBy != user.Id, "Người duyệt phải khác người phụ trách và người đề xuất; hồ sơ cần đề xuất trước.", 409);
                item.ApprovedBy = user.Id; item.Status = "Approved"; break;
            case "CLOSE":
                Require(item.Status == "Approved" && item.ApprovedBy.Length > 0 && req.VerifiedOutcome.Trim().Length > 0 && req.Evidence.Trim().Length > 0,
                    "Chỉ đóng sau phê duyệt và có kết quả đã xác minh; gửi ticket chưa đủ.", 409);
                item.VerifiedOutcome = req.VerifiedOutcome; item.Evidence = req.Evidence; item.Status = "Closed"; break;
            default: throw new ApiError(400, "Thao tác hồ sơ không hợp lệ.");
        }
        item.Version++;
        Log(s, item.ShopId, item.Id, "Case:" + req.Action, user.Id, "Local", "Applied", req.RequestId, req.Evidence, version: item.Version);
        return item;
    }
}
