using System.Globalization;
using System.Text;

namespace NexusOms;

public static class Csv
{
    public static List<ImportRow> Parse(string text)
    {
        Domain.Require(!string.IsNullOrWhiteSpace(text) && text.Length <= 2_000_000, "CSV rỗng hoặc vượt 2 MB.");
        var rows = new List<List<string>>();
        var row = new List<string>();
        var cell = new StringBuilder();
        bool quoted = false, closed = false;
        text = text.TrimStart('\uFEFF');
        for (int i = 0; i < text.Length; i++)
        {
            char c = text[i];
            if (quoted)
            {
                if (c == '"' && i + 1 < text.Length && text[i + 1] == '"') { cell.Append('"'); i++; }
                else if (c == '"') { quoted = false; closed = true; }
                else cell.Append(c);
            }
            else if (c == '"')
            {
                Domain.Require(cell.Length == 0 && !closed, "Dấu nháy CSV không hợp lệ.");
                quoted = true;
            }
            else if (c == ',' || c == '\n' || c == '\r')
            {
                row.Add(cell.ToString()); cell.Clear(); closed = false;
                if (c != ',')
                {
                    if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                    if (row.Any(x => x.Length > 0)) rows.Add(row);
                    row = [];
                }
            }
            else { Domain.Require(!closed, "Ký tự sau dấu đóng nháy CSV không hợp lệ."); cell.Append(c); }
        }
        Domain.Require(!quoted, "CSV chưa đóng dấu nháy.");
        row.Add(cell.ToString());
        if (row.Any(x => x.Length > 0)) rows.Add(row);
        Domain.Require(rows.Count >= 2 && rows.Count <= 5001, "CSV cần header và 1–5000 dòng dữ liệu.");
        var headers = rows[0].Select(x => x.Trim()).ToArray();
        Domain.Require(headers.All(x => x.Length > 0) && headers.Distinct().Count() == headers.Length, "Header rỗng hoặc trùng.");
        return rows.Skip(1).Select((r, i) => new ImportRow
        {
            RowNumber = i + 2,
            Data = headers.Select((h, j) => (h, value: j < r.Count ? r[j].Trim() : "")).ToDictionary(x => x.h, x => x.value),
            Classification = r.Count == headers.Length ? "accepted" : "rejected",
            Reason = r.Count == headers.Length ? "" : "Số cột không khớp header"
        }).ToList();
    }
    public static string Encode(IEnumerable<IEnumerable<object?>> rows) => "\uFEFF" + string.Join("\r\n", rows.Select(r => string.Join(",", r.Select(Escape))));
    private static string Escape(object? value)
    {
        string s = Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
        if (value is string)
        {
            var trimmed = s.AsSpan().TrimStart();
            if (s.StartsWith('\t') || s.StartsWith('\r') || s.StartsWith('\n') ||
                (!trimmed.IsEmpty && "=+-@".Contains(trimmed[0])))
                s = "'" + s;
        }
        return "\"" + s.Replace("\"", "\"\"") + "\"";
    }
}

public static class Imports
{
    private static readonly Dictionary<string, string[]> Headers = new()
    {
        ["orders"] = "legalEntityId,channel,shopId,sourceOrderId,sourceLineId,sourceRevision,sourceState,listingId,variantId,qty,netMinor,currency,orderAt".Split(','),
        ["sku"] = "legalEntityId,skuId,name,uom,serialRequired".Split(','),
        ["mapping"] = "legalEntityId,channel,shopId,listingId,variantId,skuId,mappingVersion,effectiveAt".Split(','),
        ["opening_stock"] = "legalEntityId,warehouseId,locationId,skuId,sellablePhysical,nonSellablePhysical,reserved,buffer,snapshotAt".Split(',')
    };
    public static string Template(string kind) => Headers.TryGetValue(kind, out var h) ? string.Join(',', h) + "\r\n" : throw new ApiError(400, "Loại CSV không hợp lệ.");
    private static string V(ImportRow r, string key) => r.Data.GetValueOrDefault(key, "");
    private static decimal Number(ImportRow r, string key, bool positive = false)
    {
        Domain.Require(decimal.TryParse(V(r, key), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var value)
            && value >= 0 && (!positive || value > 0), $"{key}: cần số {(positive ? "dương" : "không âm")}");
        return value;
    }
    private static int Revision(ImportRow r, string key)
    {
        Domain.Require(int.TryParse(V(r, key), out var value) && value > 0, $"{key}: cần số nguyên dương");
        return value;
    }
    private static string Timestamp(ImportRow r, string key)
    {
        Domain.Require(Domain.Utc(V(r, key)), $"{key}: cần timestamp UTC kết thúc bằng Z");
        return V(r, key);
    }
    public static Batch Preview(State state, LocalUser user, Shop shop, ImportRequest input)
    {
        Domain.Require(Headers.ContainsKey(input.Kind), "Loại dữ liệu không hợp lệ.");
        Domain.Require(input.Source is "CSV" or "Manual", "Nguồn không hợp lệ.");
        if (input.Kind != "orders") Domain.Role(user, "admin");
        if (input.OriginalBatchId.Length > 0)
            Domain.Require(state.Batches.Any(b => b.Id == input.OriginalBatchId && b.ShopId == shop.Id), "Batch gốc không thuộc shop.");
        if (input.Kind == "orders")
            Domain.Require(Domain.Utc(input.PeriodFrom) && Domain.Utc(input.PeriodTo)
                && DateTimeOffset.Parse(input.PeriodFrom) < DateTimeOffset.Parse(input.PeriodTo), "Chọn kỳ nhập hợp lệ [từ, đến), UTC.");
        var batch = new Batch { ShopId = shop.Id, Kind = input.Kind, Source = input.Source, FileName = input.FileName,
            RawCsv = input.Csv, Checksum = Domain.Hash(input.Csv), OriginalBatchId = input.OriginalBatchId,
            PeriodFrom = input.PeriodFrom, PeriodTo = input.PeriodTo, Rows = Csv.Parse(input.Csv) };
        Domain.Require(Headers[input.Kind].All(h => batch.Rows[0].Data.ContainsKey(h)), "CSV thiếu cột bắt buộc. Tải mẫu chuẩn để đối chiếu.");
        Validate(state, shop, batch);
        if (batch.Kind != "orders" && state.Batches.Any(b => b.ShopId == shop.Id && b.Kind == batch.Kind && b.Checksum == batch.Checksum && b.CommittedAt != null))
            foreach (var r in batch.Rows) { r.Classification = "duplicate"; r.Reason = "File đã commit; không áp dụng lần hai"; }
        state.Batches.Add(batch);
        Domain.Log(state, shop.Id, batch.Id, "ImportPreview", user.Id, input.Source, "Applied", batch.Id);
        return batch;
    }
    public static void Validate(State state, Shop shop, Batch batch)
    {
        foreach (var r in batch.Rows)
        {
            // Reparse before commit so column-count errors cannot be lost.
            r.Classification = "accepted"; r.Reason = "";
            try
            {
                foreach (var h in Headers[batch.Kind]) Domain.Require(V(r, h).Length > 0, $"Thiếu {h}");
                Domain.Require(V(r, "legalEntityId") == shop.LegalEntityId, "Sai pháp nhân");
                if (r.Data.ContainsKey("shopId")) Domain.Require(V(r, "shopId") == shop.Id && V(r, "channel") == shop.Channel, "Sai shop/kênh đã khai báo");
                switch (batch.Kind)
                {
                    case "orders":
                        var revision = Revision(r, "sourceRevision");
                        Number(r, "qty", true);
                        Domain.Require(long.TryParse(V(r, "netMinor"), NumberStyles.None, CultureInfo.InvariantCulture, out _), "netMinor: cần số nguyên VND không âm");
                        Domain.Require(V(r, "currency") == "VND", "Bản local chỉ hỗ trợ VND");
                        var date = DateTimeOffset.Parse(Timestamp(r, "orderAt"));
                        Domain.Require(date >= DateTimeOffset.Parse(batch.PeriodFrom) && date < DateTimeOffset.Parse(batch.PeriodTo), "Đơn ngoài kỳ khai báo");
                        var mapped = state.Mappings.Where(m => m.ShopId == shop.Id && m.ListingId == V(r, "listingId") && m.VariantId == V(r, "variantId")
                            && m.IsEffectiveAt(date)).OrderByDescending(m => m.MappingVersion).FirstOrDefault();
                        if (mapped == null) { r.Classification = "pending"; r.Reason = "Thiếu ánh xạ SKU có hiệu lực"; }
                        if (Domain.NormalState(shop.Channel, V(r, "sourceState")) == "Unknown") { r.Classification = "pending"; r.Reason = "Unknown: trạng thái nguồn chưa có mapping"; }
                        _ = revision;
                        break;
                    case "sku":
                        Domain.Require(bool.TryParse(V(r, "serialRequired"), out _), "serialRequired: true/false");
                        var sku = new Sku(shop.LegalEntityId, V(r, "skuId"), V(r, "name"), V(r, "uom"), bool.Parse(V(r, "serialRequired")));
                        var oldSku = state.Skus.Find(s => s.LegalEntityId == shop.LegalEntityId && s.SkuId == sku.SkuId);
                        if (oldSku != null) { r.Classification = oldSku == sku ? "duplicate" : "rejected"; r.Reason = oldSku == sku ? "SKU đã có" : "SKU đã có nội dung khác; không sửa snapshot lịch sử"; }
                        break;
                    case "mapping":
                        int version = Revision(r, "mappingVersion"); Timestamp(r, "effectiveAt");
                        Domain.Require(state.Skus.Any(s => s.LegalEntityId == shop.LegalEntityId && s.SkuId == V(r, "skuId")), "SKU chưa tồn tại");
                        var previous = state.Mappings.Where(m => m.ShopId == shop.Id && m.ListingId == V(r, "listingId") && m.VariantId == V(r, "variantId")).ToList();
                        var exact = previous.Find(m => m.MappingVersion == version);
                        if (exact != null)
                        {
                            bool same = exact.SkuId == V(r, "skuId") && DateTimeOffset.Parse(exact.EffectiveAt) == DateTimeOffset.Parse(V(r, "effectiveAt"));
                            r.Classification = same ? "duplicate" : "rejected"; r.Reason = same ? "Mapping đã có" : "Xung đột cùng phiên bản mapping";
                        }
                        else if (previous.Count > 0) Domain.Require(previous.All(m => m.PimProductId is null) && version > previous.Max(m => m.MappingVersion)
                            && DateTimeOffset.Parse(V(r, "effectiveAt")) >= previous.Max(m => DateTimeOffset.Parse(m.EffectiveAt)), "Mapping version/thời gian phải tăng");
                        break;
                    case "opening_stock":
                        Domain.Require(V(r, "warehouseId") == shop.WarehouseId, "Sai kho");
                        Domain.Require(state.Skus.Any(s => s.LegalEntityId == shop.LegalEntityId && s.SkuId == V(r, "skuId")), "SKU chưa tồn tại");
                        Number(r, "sellablePhysical"); Number(r, "nonSellablePhysical"); Number(r, "buffer"); Timestamp(r, "snapshotAt");
                        Domain.Require(Number(r, "reserved") == 0, "Khởi tạo local không nhận reservation không có demand; reserved phải bằng 0");
                        Domain.Require(DateTimeOffset.Parse(V(r, "snapshotAt")) <= DateTimeOffset.UtcNow.AddMinutes(5), "Snapshot không được ở tương lai");
                        var stock = state.Stocks.Find(s => s.WarehouseId == shop.WarehouseId && s.SkuId == V(r, "skuId"));
                        if (stock != null) { r.Classification = "rejected"; r.Reason = "Tồn đầu đã khởi tạo; không cộng hoặc ghi đè snapshot"; }
                        break;
                }
            }
            catch (ApiError ex) { r.Classification = "rejected"; r.Reason = ex.Message; }
        }
        var parsed = Csv.Parse(batch.RawCsv);
        foreach (var r in batch.Rows)
            if (parsed.Find(x => x.RowNumber == r.RowNumber)?.Reason is { Length: > 0 } problem) { r.Classification = "rejected"; r.Reason = problem; }

        var duplicateKeys = batch.Rows.GroupBy(r => batch.Kind switch {
            "orders" => V(r, "sourceOrderId") + "\u001f" + V(r, "sourceLineId"),
            "mapping" => V(r, "listingId") + "\u001f" + V(r, "variantId"), _ => V(r, "skuId")
        }).Where(g => g.Count() > 1);
        foreach (var group in duplicateKeys) foreach (var r in group) { r.Classification = "rejected"; r.Reason = "Khóa bị lặp trong cùng file"; }
        if (batch.Kind != "orders") return;
        foreach (var group in batch.Rows.GroupBy(r => V(r, "sourceOrderId")))
        {
            var rows = group.ToList();
            if (rows.Select(r => V(r, "sourceRevision") + "|" + V(r, "sourceState") + "|" + V(r, "orderAt")).Distinct().Count() > 1)
                foreach (var r in rows) { r.Classification = "rejected"; r.Reason = "Các dòng cùng đơn khác revision/trạng thái/thời gian"; }
            var existing = state.Orders.Find(o => o.ShopId == shop.Id && o.SourceOrderId == group.Key);
            if (existing != null && rows.All(r => r.Classification != "rejected"))
            {
                bool same = existing.SourceFingerprint == Fingerprint(rows);
                foreach (var r in rows) { r.Classification = same ? "duplicate" : "pending"; r.Reason = same ? "Đơn nguồn đã nhập" : "Conflict: đơn đã tồn tại với nội dung/revision khác; cần hồ sơ điều chỉnh"; r.OrderId = existing.Id; }
            }
            var error = rows.Find(r => r.Classification == "rejected") ?? rows.Find(r => r.Classification == "pending");
            if (error != null) foreach (var r in rows) { r.Classification = error.Classification; r.Reason = error.Reason + (r == error ? "" : " — giữ toàn bộ đơn"); }
        }
    }
    private static string Fingerprint(List<ImportRow> rows) => Domain.Hash(System.Text.Json.JsonSerializer.Serialize(rows.OrderBy(r => V(r, "sourceLineId"))
        .Select(r => r.Data.OrderBy(k => k.Key).ToDictionary(k => k.Key, k => k.Value)), Store.Json));
    public static Batch Commit(State state, LocalUser user, Shop shop, Batch batch)
    {
        if (batch.CommittedAt != null) return batch;
        Domain.Require(!state.Settings.Frozen, "Nguồn local đang freeze.", 409);
        if (batch.Kind != "orders") Domain.Role(user, "admin");
        Validate(state, shop, batch);
        if (batch.Kind != "orders" && state.Batches.Any(b => b.Id != batch.Id && b.ShopId == shop.Id && b.Kind == batch.Kind && b.Checksum == batch.Checksum && b.CommittedAt != null))
            foreach (var r in batch.Rows) { r.Classification = "duplicate"; r.Reason = "File đã commit; không áp dụng lần hai"; }
        foreach (var r in batch.Rows.Where(r => r.Classification == "accepted"))
        {
            switch (batch.Kind)
            {
                case "sku": state.Skus.Add(new(shop.LegalEntityId, V(r, "skuId"), V(r, "name"), V(r, "uom"), bool.Parse(V(r, "serialRequired")))); break;
                case "mapping": state.Mappings.Add(new(shop.Id, V(r, "listingId"), V(r, "variantId"), V(r, "skuId"), Revision(r, "mappingVersion"), V(r, "effectiveAt"))); break;
                case "opening_stock":
                    Domain.Require(!state.Orders.Any(o => state.Shops.Find(s => s.Id == o.ShopId)?.WarehouseId == shop.WarehouseId), "Kho đã có đơn; không được nhập tồn đầu sau go-live.", 409);
                    state.Stocks.Add(new() { LegalEntityId = shop.LegalEntityId, WarehouseId = shop.WarehouseId, SkuId = V(r, "skuId"),
                        SellablePhysical = Number(r, "sellablePhysical"), NonSellablePhysical = Number(r, "nonSellablePhysical"),
                        Buffer = Number(r, "buffer"), SnapshotAt = V(r, "snapshotAt") });
                    break;
            }
        }
        if (batch.Kind == "orders")
        {
            foreach (var group in batch.Rows.Where(r => r.Classification == "accepted").GroupBy(r => V(r, "sourceOrderId")))
            {
                var first = group.First();
                var order = new Order { ShopId = shop.Id, SourceOrderId = group.Key, SourceRevision = Revision(first, "sourceRevision"),
                    SourceState = V(first, "sourceState"), OrderAt = V(first, "orderAt"), BatchId = batch.Id,
                    SourceFingerprint = Fingerprint(group.ToList()), Status = Domain.NormalState(shop.Channel, V(first, "sourceState")),
                    DeadlineAt = DateTimeOffset.Parse(V(first, "orderAt")).AddDays(1).ToString("O") };
                foreach (var r in group)
                {
                    var m = state.Mappings.Where(m => m.ShopId == shop.Id && m.ListingId == V(r, "listingId") && m.VariantId == V(r, "variantId")
                        && m.IsEffectiveAt(DateTimeOffset.Parse(order.OrderAt))).MaxBy(m => m.MappingVersion)!;
                    var sku = state.Skus.Single(s => s.LegalEntityId == shop.LegalEntityId && s.SkuId == m.SkuId);
                    order.Lines.Add(new(V(r, "sourceLineId"), m.ListingId, m.VariantId, m.SkuId, m.MappingVersion,
                        sku.Uom, sku.SerialRequired, Number(r, "qty", true), long.Parse(V(r, "netMinor")), V(r, "currency")));
                    r.OrderId = order.Id;
                }
                state.Orders.Add(order);
                Domain.Log(state, shop.Id, order.Id, "OrderImported", user.Id, batch.Source, "Applied", batch.Id, version: order.Version);
                Domain.Emit(state, order, "OrderImported", batch.Id);
            }
            foreach (var group in batch.Rows.Where(r => r.Classification is "pending" or "rejected").GroupBy(r => V(r, "sourceOrderId")))
                Domain.OpenCase(state, shop.Id, group.First().OrderId ?? "", batch.Id, group.First().Reason, user.Id);
        }
        batch.CommittedAt = Domain.Now();
        Domain.Log(state, shop.Id, batch.Id, "ImportCommitted", user.Id, batch.Source, "Applied", batch.Id);
        return batch;
    }
}
