using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using NexusOms;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("sign-in", context => System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "local",
        _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
});
builder.Services.AddProblemDetails();
builder.Services.ConfigureHttpJsonOptions(options => options.SerializerOptions.MaxDepth = 32);
SQLitePCL.Batteries_V2.Init();
builder.WebHost.UseUrls(builder.Configuration["urls"] ?? "http://127.0.0.1:5080");
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 3_000_000);
var dataPath = builder.Configuration["DataPath"] ?? Path.Combine(builder.Environment.ContentRootPath, "data", "nexus-oms.db");
var keyPath = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(dataPath))!, "keys");
Directory.CreateDirectory(keyPath);
builder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(keyPath));
var productionShops = builder.Environment.IsDevelopment() ? null : builder.Configuration.GetSection("OmsShops").Get<List<Shop>>() ?? [];
var productionUsers = builder.Environment.IsDevelopment() ? null : builder.Configuration.GetSection("OmsUsers").Get<List<LocalUser>>() ?? [];
if (productionShops is not null && productionUsers is not null)
{
    var shopIds = productionShops.Select(shop => shop.Id).ToHashSet(StringComparer.Ordinal);
    if (shopIds.Count == 0 || shopIds.Count != productionShops.Count ||
        productionShops.Any(shop => new[] { shop.Id, shop.Name, shop.Channel, shop.LegalEntityId, shop.WarehouseId }.Any(string.IsNullOrWhiteSpace)) ||
        !productionUsers.Any(user => user.Role == "admin") ||
        productionUsers.Select(user => user.Id).Distinct(StringComparer.Ordinal).Count() != productionUsers.Count ||
        productionUsers.Any(user => string.IsNullOrWhiteSpace(user.Id) || string.IsNullOrWhiteSpace(user.Name) ||
            string.IsNullOrWhiteSpace(user.PasswordHash) || user.Role is not ("admin" or "ops" or "checker" or "viewer") ||
            user.ShopIds is not { Length: > 0 } || user.ShopIds.Any(id => !shopIds.Contains(id))))
        throw new InvalidOperationException("Configure valid OmsShops and OmsUsers before starting OMS outside Development.");
}
builder.Services.AddSingleton(new Store(dataPath, productionShops, productionUsers));
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "nexus-local-session"; o.Cookie.HttpOnly = true; o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.SecurePolicy = builder.Environment.IsDevelopment() ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
    o.ExpireTimeSpan = TimeSpan.FromHours(8); o.SlidingExpiration = false;
    o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = 401; return Task.CompletedTask; };
    o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
});
builder.Services.AddAuthorization();
builder.Services.AddHttpClient<WarehouseBridge>(client => client.Timeout = TimeSpan.FromSeconds(8))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.WebHost.ConfigureKestrel(options =>
{
    options.AddServerHeader = false;
});
var app = builder.Build();
app.Use(async (context, next) =>
{
    context.Response.OnStarting(() =>
    {
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (context.Request.Path.StartsWithSegments("/api") || context.Request.Path.StartsWithSegments("/internal"))
            context.Response.Headers.CacheControl = "no-store";
        return Task.CompletedTask;
    });
    await next();
});
app.UseExceptionHandler();
app.UseRouting();
app.UseRateLimiter();
app.Use(async (ctx, next) =>
{
    try
    {
        if (ctx.Request.Method is not ("GET" or "HEAD" or "OPTIONS"))
            Domain.Require(ctx.Request.Headers["X-Nexus-Request"] == "1", "Thiếu header bảo vệ yêu cầu local.", 403);
        await next();
    }
    catch (ApiError ex) { ctx.Response.StatusCode = ex.Status; await ctx.Response.WriteAsJsonAsync(new { error = ex.Message }); }
    catch (BadHttpRequestException) { ctx.Response.StatusCode = 400; await ctx.Response.WriteAsJsonAsync(new { error = "JSON/yêu cầu không hợp lệ." }); }
});
app.UseAuthentication(); app.UseAuthorization();
app.MapGet("/api/health", () => new { status = "ok", mode = "Local", storage = "SQLite" });
app.MapPost("/internal/contracts/H03/events", PimMappings.Receive);
app.MapPost("/api/login", async (LoginRequest req, Store db, HttpContext ctx) =>
{
    if (string.IsNullOrWhiteSpace(req.Username) || req.Password is not { Length: > 0 and <= 128 } ||
        (!app.Environment.IsDevelopment() && req.Password == "LocalOms!2026")) return Results.Unauthorized();
    var user = db.Read(s => s.Users.Find(u => u.Id == req.Username));
    Domain.Require(user != null && new PasswordHasher<string>().VerifyHashedPassword(req.Username, user.PasswordHash, req.Password) != PasswordVerificationResult.Failed,
        "Sai tài khoản hoặc mật khẩu.", 401);
    var claims = new[] { new Claim(ClaimTypes.NameIdentifier, user!.Id) };
    await ctx.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
    return Results.Ok(new { user.Id, user.Name, user.Role });
}).RequireRateLimiting("sign-in");
var api = app.MapGroup("/api").RequireAuthorization();
api.AddEndpointFilter(async (context, next) =>
{
    foreach (var input in context.Arguments.Where(x => x is ImportRequest or ActionRequest or CaseRequest or ConfigRequest))
    {
        var json = JsonSerializer.SerializeToElement(input, Store.Json);
        Domain.Require(json.EnumerateObject().All(p => p.Value.ValueKind != JsonValueKind.Null), "Không chấp nhận trường null.");
    }
    return await next(context);
});
static LocalUser User(State s, HttpContext ctx) => s.Users.Find(u => u.Id == ctx.User.FindFirstValue(ClaimTypes.NameIdentifier)) ?? throw new ApiError(401, "Phiên không hợp lệ.");
static Shop ShopFor(State s, HttpContext ctx) => Domain.Scope(s, User(s, ctx), ctx.Request.Query["shopId"].ToString());
static Order OrderFor(State s, Shop shop, string id) => s.Orders.Find(o => o.Id == id && o.ShopId == shop.Id) ?? throw new ApiError(404, "Không tìm thấy đơn trong shop.");
static Batch BatchFor(State s, Shop shop, string id) => s.Batches.Find(b => b.Id == id && b.ShopId == shop.Id) ?? throw new ApiError(404, "Không tìm thấy batch trong shop.");
api.MapGet("/session", (Store db, HttpContext ctx) => db.Read(s => { var u = User(s, ctx); return new { user = new { u.Id, u.Name, u.Role }, shops = s.Shops.Where(x => u.ShopIds.Contains(x.Id)) }; }));
api.MapPost("/logout", async (HttpContext ctx) => { await ctx.SignOutAsync(); return Results.NoContent(); });
api.MapGet("/workspace", (Store db, HttpContext ctx) => db.Read(s =>
{
    var shop = ShopFor(s, ctx);
    return new { shop, warehouseIntegrationEnabled = WarehouseBridge.IsConfigured(app.Configuration, app.Environment), orders = s.Orders.Where(o => o.ShopId == shop.Id).OrderByDescending(o => o.OrderAt),
        skus = s.Skus.Where(x => x.LegalEntityId == shop.LegalEntityId), mappings = s.Mappings.Where(x => x.ShopId == shop.Id),
        stocks = s.Stocks.Where(x => x.WarehouseId == shop.WarehouseId),
        batches = s.Batches.Where(x => x.ShopId == shop.Id).OrderByDescending(x => x.CreatedAt).Select(b => new { b.Id, b.Kind, b.Source, b.FileName, b.Checksum, b.CreatedAt, b.CommittedAt, b.OriginalBatchId,
            total = b.Rows.Count, accepted = b.Rows.Count(r => r.Classification == "accepted"), duplicate = b.Rows.Count(r => r.Classification == "duplicate"), rejected = b.Rows.Count(r => r.Classification == "rejected"), pending = b.Rows.Count(r => r.Classification == "pending") }),
        cases = s.Cases.Where(x => x.ShopId == shop.Id), events = s.Events.Where(x => x.ShopId == shop.Id).OrderByDescending(x => x.RecordedAt),
        stockEntries = s.StockEntries.Where(x => x.ShopId == shop.Id), outbox = s.Outbox.Where(x => x.ShopId == shop.Id), settings = s.Settings,
        users = s.Users.Where(x => x.ShopIds.Contains(shop.Id)).Select(x => new { x.Id, x.Name, x.Role }) };
}));
api.MapGet("/imports/template/{kind}", (string kind, Store db, HttpContext ctx) => { db.Read(s => ShopFor(s, ctx)); return Results.File(Encoding.UTF8.GetBytes("\uFEFF" + Imports.Template(kind)), "text/csv; charset=utf-8", kind + ".csv"); });
api.MapPost("/imports/preview", (ImportRequest req, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); Domain.Role(u, "admin", "ops", "checker");
    Domain.Require(!s.Settings.Frozen, "Nguồn local đang freeze.", 409);
    return Imports.Preview(s, u, shop, req);
}));
api.MapGet("/imports/{id}", (string id, Store db, HttpContext ctx) => db.Read(s => BatchFor(s, ShopFor(s, ctx), id)));
api.MapPost("/imports/{id}/commit", (string id, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); Domain.Role(u, "admin", "ops", "checker");
    return Imports.Commit(s, u, shop, BatchFor(s, shop, id));
}));
api.MapGet("/imports/{id}/errors", (string id, Store db, HttpContext ctx) => db.Read(s =>
{
    var b = BatchFor(s, ShopFor(s, ctx), id);
    var rows = new List<IEnumerable<object?>> { new object[] { "originalBatchId", "originalRowNumber", "sourceOrderId", "classification", "reason" } };
    rows.AddRange(b.Rows.Where(r => r.Classification is "rejected" or "pending").Select(r => new object[] { b.Id, r.RowNumber, r.Data.GetValueOrDefault("sourceOrderId", ""), r.Classification, r.Reason }));
    return Results.File(Encoding.UTF8.GetBytes(Csv.Encode(rows)), "text/csv; charset=utf-8", "errors-" + id + ".csv");
}));
api.MapPost("/orders/{id}/actions", (string id, ActionRequest req, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); Domain.Role(u, "admin", "ops", "checker");
    var order = OrderFor(s, shop, id);
    Domain.Require(order.WarehouseLocations is null || req.Action is not ("PACKED" or "HANDED_OVER" or "HOLD_ACK"),
        "Hãy đồng bộ chứng cứ thực tế từ WMS cho đơn đã gửi kho.", 409);
    return Domain.Once(s, u, shop.Id, "order:" + id, req.RequestId, req, () => Domain.OrderAction(s, u, shop, order, req));
}));
api.MapPost("/orders/{id}/warehouse/dispatch", async (string id, Store db, HttpContext ctx, WarehouseBridge bridge, CancellationToken ct) =>
{
    bridge.EnsureConfigured();
    var command = db.Write(s =>
    {
        var shop = ShopFor(s, ctx);
        var user = User(s, ctx);
        Domain.Role(user, "admin", "ops");
        var order = OrderFor(s, shop, id);
        Domain.Require(!s.Settings.Frozen && order.ReleaseId.Length > 0 && order.PackageState == "RELEASED" &&
            order.ReservationState == "Active" && !order.CancelPending && !order.HoldAcknowledged,
            "Cần lệnh kho còn hiệu lực và chưa có yêu cầu hủy.", 409);
        Domain.Require(order.Lines.Count is > 0 and <= 100 && order.Lines.All(line =>
            line.Uom == "EA" && !line.SerialRequired && line.Qty > 0 && line.Qty <= int.MaxValue && line.Qty == decimal.Truncate(line.Qty)),
            "Chỉ hỗ trợ tối đa 100 dòng EA nguyên, không yêu cầu serial.", 409);
        if (order.WarehouseLocations is null)
        {
            order.WarehouseLocations = order.Lines.Select(x => x.SkuId).Distinct(StringComparer.Ordinal)
                .ToDictionary(sku => sku, bridge.LocationFor, StringComparer.Ordinal);
            Domain.Log(s, shop.Id, order.Id, "WarehouseDispatchRequested", user.Id, "WMS", "Pending",
                order.ReleaseId, "Đã lưu vị trí xuất để gửi lại cùng lệnh.");
        }
        return new WarehouseRelease(shop.WarehouseId, order.ReleaseId, order.ReleaseVersion, order.Id,
            order.Lines.Select(x => new WarehouseReleaseItem(x.SourceLineId, x.SkuId, order.WarehouseLocations[x.SkuId], (int)x.Qty)).ToArray());
    });
    return Results.Ok(await bridge.DispatchAsync(command, ct));
});
api.MapPost("/orders/{id}/warehouse/sync", async (string id, Store db, HttpContext ctx, WarehouseBridge bridge, CancellationToken ct) =>
{
    var releaseId = db.Read(s =>
    {
        var shop = ShopFor(s, ctx);
        var user = User(s, ctx);
        Domain.Role(user, "admin", "ops", "checker");
        var order = OrderFor(s, shop, id);
        Domain.Require(!s.Settings.Frozen && order.WarehouseLocations is not null && order.ReleaseId.Length > 0,
            "Đơn chưa được gửi WMS hoặc nguồn đang freeze.", 409);
        return order.ReleaseId;
    });
    var result = await bridge.GetAsync(releaseId, ct);
    return Results.Ok(db.Write(s =>
    {
        var shop = ShopFor(s, ctx);
        var user = User(s, ctx);
        var order = OrderFor(s, shop, id);
        Domain.Require(!s.Settings.Frozen && order.ReleaseId == result.ReleaseId &&
            result.Lines.Select(x => x.DemandLineId).Order(StringComparer.Ordinal)
                .SequenceEqual(order.Lines.Select(x => x.SourceLineId).Order(StringComparer.Ordinal)),
            "Chứng cứ WMS không khớp các dòng lệnh kho.", 409);
        var evidence = string.Join(", ", result.Lines.Select(x => $"{x.Code}: {x.Status}"));
        void Record(string action)
        {
            var requestId = $"wms:{releaseId}:{action}";
            Domain.OrderAction(s, user, shop, order, new ActionRequest(requestId, order.Version, action, evidence, OccurredAt: Domain.Now()));
        }
        if (result.Lines.All(x => x.Status == "Cancelled") && order.CancelPending && !order.HoldAcknowledged)
            Record("HOLD_ACK");
        if (result.Lines.All(x => x.Status is "Packed" or "HandedOver") && order.PackageState == "RELEASED")
            Record("PACKED");
        if (result.Lines.All(x => x.Status == "HandedOver") && order.PackageState == "PACKED")
            Record("HANDED_OVER");
        return new { order, warehouse = result };
    }));
});
api.MapPost("/cases/{id}/actions", (string id, CaseRequest req, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); Domain.Role(u, "admin", "ops", "checker");
    var item = s.Cases.Find(c => c.Id == id && c.ShopId == shop.Id) ?? throw new ApiError(404, "Không có hồ sơ trong shop.");
    return Domain.Once(s, u, shop.Id, "case:" + id, req.RequestId, req, () => Domain.CaseAction(s, u, item, req));
}));
api.MapPost("/stock/verify", (ActionRequest req, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); Domain.Role(u, "admin", "checker");
    return Domain.Once(s, u, shop.Id, "stock-verify", req.RequestId, req, () =>
    {
        Domain.Require(!s.Settings.Frozen && req.Evidence.Trim().Length > 0 && Domain.Utc(req.OccurredAt), "Cần chứng cứ kiểm kê và thời điểm UTC; nguồn phải đang mở.");
        Domain.Require(DateTimeOffset.Parse(req.OccurredAt) <= DateTimeOffset.UtcNow.AddMinutes(5) && DateTimeOffset.UtcNow - DateTimeOffset.Parse(req.OccurredAt) < TimeSpan.FromHours(24), "Chứng cứ tồn cần trong 24 giờ gần nhất.");
        foreach (var stock in s.Stocks.Where(x => x.WarehouseId == shop.WarehouseId)) stock.SnapshotAt = req.OccurredAt;
        Domain.Log(s, shop.Id, shop.WarehouseId, "StockVerifiedUnchanged", u.Id, "ManualEvidence", "Applied", req.RequestId, req.Evidence, req.OccurredAt);
        return new { verified = true };
    });
}));
api.MapPost("/settings/actions", (ConfigRequest req, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); Domain.Role(u, "admin", "checker");
    return Domain.Once(s, u, shop.Id, "settings", req.RequestId, req, () =>
    {
        var c = s.Settings;
        Domain.Require(req.ExpectedVersion == c.Version, "Cấu hình đã thay đổi.", 409);
        if (req.Action == "FREEZE") { Domain.Role(u, "admin"); Domain.Require(!c.Frozen, "Đã freeze.", 409); c.Frozen = true; c.ProposedBy = u.Id; c.Checkpoint = ""; }
        else if (req.Action == "RECONCILE")
        {
            Domain.Role(u, "checker", "admin"); Domain.Require(c.Frozen && c.ProposedBy != u.Id, "Cần freeze và người kiểm tra khác người đề xuất.", 409);
            Domain.Require(req.Checkpoint.Trim().Length > 0, "Cần chứng cứ đối chiếu/checkpoint.");
            foreach (var stock in s.Stocks)
            {
                var expected = s.Orders.Where(o => o.ReservationState == "Active" && s.Shops.Single(x => x.Id == o.ShopId).WarehouseId == stock.WarehouseId)
                    .SelectMany(o => o.Lines).Where(l => l.SkuId == stock.SkuId).Sum(l => l.Qty);
                Domain.Require(expected == stock.Reserved, "Sổ tồn và reservation chưa khớp.", 409);
            }
            c.Checkpoint = req.Checkpoint;
        }
        else if (req.Action == "UNFREEZE") { Domain.Role(u, "admin"); Domain.Require(c.Frozen && c.Checkpoint.Length > 0, "Cần đối chiếu độc lập trước mở lại.", 409); c.Frozen = false; c.ProposedBy = ""; }
        else throw new ApiError(400, "Bản này chỉ chạy Local. Connected chưa được triển khai.");
        c.Version++;
        Domain.Log(s, shop.Id, "settings", req.Action, u.Id, "Local", "Applied", req.RequestId, req.Checkpoint, version: c.Version);
        return c;
    });
}));
api.MapGet("/orders/{id}/release.csv", (string id, Store db, HttpContext ctx) => db.Write(s =>
{
    var shop = ShopFor(s, ctx); var u = User(s, ctx); var o = OrderFor(s, shop, id);
    Domain.Require(o.ReleaseId.Length > 0, "Chưa phát lệnh kho.", 409);
    var rows = new List<IEnumerable<object?>> { new object[] { "releaseId", "releaseVersion", "demandId", "demandVersion", "warehouseId", "demandLineId", "skuId", "uom", "qty", "approvedBy" } };
    rows.AddRange(o.Lines.Select(l => new object[] { o.ReleaseId, o.ReleaseVersion, o.Id, o.ReleaseVersion, shop.WarehouseId, l.SourceLineId, l.SkuId, l.Uom, l.Qty, o.ReleasedBy }));
    for (int i = 0; i < s.Outbox.Count; i++) if (s.Outbox[i].OrderId == id && s.Outbox[i].Type == "FulfillmentReleased") s.Outbox[i] = s.Outbox[i] with { Status = "Exported" };
    Domain.Log(s, shop.Id, id, "ReleaseExported", u.Id, "Local", "Applied", o.ReleaseId, version: o.ReleaseVersion);
    return Results.File(Encoding.UTF8.GetBytes(Csv.Encode(rows)), "text/csv; charset=utf-8", "release-" + o.ReleaseId + ".csv");
}));
api.MapGet("/reports", (Store db, HttpContext ctx) => db.Read(s => Report(s, ctx)));
api.MapGet("/reports/export", (Store db, HttpContext ctx) => db.Write(s =>
{
    var report = Report(s, ctx);
    var metadata = new Dictionary<string, string> { ["shopId"] = report.Shop.Id, ["channel"] = report.Shop.Channel,
        ["from"] = report.From, ["to"] = report.To, ["statusFilter"] = report.StatusFilter, ["timezone"] = report.Timezone,
        ["snapshotAt"] = report.SnapshotAt, ["definitionVersion"] = report.DefinitionVersion, ["grain"] = "order",
        ["coverage"] = report.Coverage, ["unknownCount"] = report.UnknownCount.ToString(), ["unresolvedBatchCount"] = report.UnresolvedBatchCount.ToString() };
    var rows = new List<IEnumerable<object?>> { new object[] { "shopId", "channel", "sourceOrderId", "orderAt", "status", "packageState", "paymentState", "netMinor", "timezone", "snapshotAt", "definitionVersion", "from", "to", "statusFilter" } };
    rows.AddRange(report.Orders.Select(o => new object[] { report.Shop.Id, report.Shop.Channel, o.SourceOrderId, o.OrderAt, o.Status, o.PackageState, o.PaymentState,
        o.Lines.Sum(l => l.NetMinor), report.Timezone, report.SnapshotAt, report.DefinitionVersion, report.From, report.To, report.StatusFilter }));
    Domain.Log(s, report.Shop.Id, "report", "ReportExported", User(s, ctx).Id, "Local", "Applied", Guid.NewGuid().ToString("N"),
        JsonSerializer.Serialize(new { report.From, report.To, report.StatusFilter, report.Timezone, report.SnapshotAt, report.DefinitionVersion }, Store.Json));
    if (ctx.Request.Query["format"] == "xlsx") return Results.File(Xlsx.Create(rows, metadata), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "oms-report.xlsx");
    if (report.Orders.Count == 0)
        rows.Add(new object[] { report.Shop.Id, report.Shop.Channel, "", "", "", "", "", "", report.Timezone, report.SnapshotAt, report.DefinitionVersion, report.From, report.To, report.StatusFilter });
    return Results.File(Encoding.UTF8.GetBytes(Csv.Encode(rows)), "text/csv; charset=utf-8", "oms-report.csv");
}));
static ReportResult Report(State s, HttpContext ctx)
{
    var shop = ShopFor(s, ctx);
    string from = ctx.Request.Query["from"].ToString(), to = ctx.Request.Query["to"].ToString(), status = ctx.Request.Query["status"].ToString();
    Domain.Require(Domain.Utc(from) && Domain.Utc(to) && DateTimeOffset.Parse(from) < DateTimeOffset.Parse(to), "Chọn kỳ báo cáo UTC hợp lệ.");
    var orders = s.Orders.Where(o => o.ShopId == shop.Id && DateTimeOffset.Parse(o.OrderAt) >= DateTimeOffset.Parse(from)
        && DateTimeOffset.Parse(o.OrderAt) < DateTimeOffset.Parse(to) && (status.Length == 0 || o.Status == status)).ToList();
    return new(shop, from, to, status, s.Settings.Timezone, Domain.Now(), "oms-local-v1", orders.Count,
        orders.Count(o => o.Status == "Unknown"), s.Batches.Count(b => b.ShopId == shop.Id && b.Rows.Any(r => r.Classification is "pending" or "rejected")),
        s.Batches.Any(b => b.ShopId == shop.Id && b.Kind == "orders" && b.CommittedAt != null) ? "ImportedDataOnly" : "MissingSource",
        orders.Sum(o => o.Lines.Sum(l => l.NetMinor)), orders);
}
app.Run();
record ReportResult(Shop Shop, string From, string To, string StatusFilter, string Timezone, string SnapshotAt, string DefinitionVersion,
    int OrderCount, int UnknownCount, int UnresolvedBatchCount, string Coverage, long NetMinor, List<Order> Orders);
