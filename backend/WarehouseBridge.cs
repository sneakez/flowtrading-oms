using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace NexusOms;

public sealed class WarehouseBridge(HttpClient client, IConfiguration config, IHostEnvironment environment)
{
    public static bool IsConfigured(IConfiguration config, IHostEnvironment environment) => BaseAddress(config, environment) is not null &&
        !string.IsNullOrWhiteSpace(config["Wms:Token"]);

    public void EnsureConfigured() =>
        Domain.Require(IsConfigured(config, environment), "Chưa cấu hình URL và token WMS.", 503);

    public string LocationFor(string sku)
    {
        var location = config.GetSection("Wms:Locations")[sku] ?? config["Wms:DefaultLocation"];
        Domain.Require(!string.IsNullOrWhiteSpace(location), $"Chưa cấu hình vị trí xuất WMS cho SKU {sku}.", 409);
        return location!.Trim();
    }

    public Task<WarehouseReleaseStatus> DispatchAsync(WarehouseRelease command, CancellationToken ct) =>
        SendAsync(HttpMethod.Post, "", JsonContent.Create(command), ct);

    public Task<WarehouseReleaseStatus> GetAsync(string id, CancellationToken ct) =>
        SendAsync(HttpMethod.Get, "/" + Uri.EscapeDataString(id), null, ct);

    private async Task<WarehouseReleaseStatus> SendAsync(HttpMethod method, string suffix, HttpContent? content, CancellationToken ct)
    {
        EnsureConfigured();
        using var request = new HttpRequestMessage(method, new Uri(BaseAddress(config, environment)!, "api/wms/integrations/oms/releases" + suffix));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", config["Wms:Token"]);
        request.Content = content;
        try
        {
            using var response = await client.SendAsync(request, ct);
            if (response.StatusCode == HttpStatusCode.Conflict)
                throw new ApiError(409, "WMS giữ lệnh do không đủ tồn hoặc nội dung lệnh không nhất quán.");
            if (response.StatusCode == HttpStatusCode.NotFound)
                throw new ApiError(409, "WMS chưa nhận lệnh. Kiểm tra rồi gửi lại cùng mã phát hành.");
            if (!response.IsSuccessStatusCode)
                throw new ApiError(503, $"WMS chưa xác nhận yêu cầu ({(int)response.StatusCode}).");
            var result = await response.Content.ReadFromJsonAsync<WarehouseReleaseStatus>(cancellationToken: ct);
            if (result is null || string.IsNullOrWhiteSpace(result.ReleaseId) ||
                result.Lines is not { Length: > 0 } || result.Lines.Any(x => x is null ||
                    string.IsNullOrWhiteSpace(x.DemandLineId) || string.IsNullOrWhiteSpace(x.Code) ||
                    x.Status is not ("Reserved" or "Picking" or "Packed" or "HandedOver" or "Cancelled")))
                throw new ApiError(503, "WMS trả về chứng cứ không hợp lệ.");
            return result;
        }
        catch (Exception error) when (error is HttpRequestException or JsonException ||
            error is OperationCanceledException && !ct.IsCancellationRequested)
        {
            throw new ApiError(503, "Chưa nhận được xác nhận WMS. Có thể thử lại cùng mã lệnh.");
        }
    }

    private static Uri? BaseAddress(IConfiguration config, IHostEnvironment environment)
    {
        if (!Uri.TryCreate(config["Wms:BaseUrl"], UriKind.Absolute, out var address) ||
            address.UserInfo.Length > 0 || address.Query.Length > 0 || address.Fragment.Length > 0)
            return null;

        var composeDevelopmentHost = environment.IsDevelopment() && config.GetValue<bool>("Wms:AllowComposeHttp") &&
            address.Host == "wms-api" && address.Port == 8080;
        if (!(address.Scheme == Uri.UriSchemeHttps || address.Scheme == Uri.UriSchemeHttp && (address.IsLoopback || composeDevelopmentHost)))
            return null;

        return new Uri(address.AbsoluteUri.TrimEnd('/') + "/");
    }
}

public sealed record WarehouseRelease(string WarehouseId, string ReleaseId, int ReleaseVersion, string DemandId, WarehouseReleaseItem[] Lines);
public sealed record WarehouseReleaseItem(string DemandLineId, string SkuId, string Location, int Qty);
public sealed record WarehouseReleaseStatus(string ReleaseId, WarehouseReleaseLine[] Lines);
public sealed record WarehouseReleaseLine(string DemandLineId, Guid WorkOrderId, string Code, string Status);
