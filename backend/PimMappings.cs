using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace NexusOms;

public static class PimMappings
{
    public static IResult Receive(JsonElement input, Store store, IConfiguration config, HttpContext context)
    {
        if (!config.GetValue<bool>("PimIntegration:Enabled")) return Results.NotFound();
        var secret = config["PimIntegration:Token"];
        var auth = context.Request.Headers.Authorization.ToString();
        if (string.IsNullOrWhiteSpace(secret) || !auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) ||
            !CryptographicOperations.FixedTimeEquals(Digest(secret), Digest(auth[7..]))) return Results.Unauthorized();

        try
        {
            var evt = input.GetProperty("event");
            var data = evt.GetProperty("data");
            var messageId = Required(evt, "messageId");
            var key = Required(evt, "idempotencyKey");
            var sourceLegalEntity = Required(evt, "legalEntityId");
            var sourceShop = Required(data, "shopId");
            var channel = Required(data, "channel");
            var listing = Required(data, "listingId");
            var variant = Required(data, "variantId");
            var pimSkuId = Required(data, "skuId");
            var sku = Required(input, "sku");
            var productName = Required(input, "productName");
            var uom = Required(data, "uom");
            var version = data.GetProperty("mappingVersion").GetInt32();
            var withdrawn = Required(data, "status") == "WITHDRAWN";
            var effectiveValue = Required(data, "effectiveAt");
            Domain.Require(effectiveValue.EndsWith('Z') && DateTimeOffset.TryParse(effectiveValue, out _), "Invalid H03 effective time.");
            var effective = DateTimeOffset.Parse(effectiveValue).ToUniversalTime();
            var effectiveUntil = input.TryGetProperty("effectiveUntil", out var until) && until.ValueKind != JsonValueKind.Null
                ? until.GetDateTimeOffset().ToUniversalTime() : (DateTimeOffset?)null;
            Domain.Require(Required(evt, "contractId") == "H03" && evt.GetProperty("schemaVersion").GetInt32() == 2 &&
                Required(evt, "kind") == "EVENT" && Required(evt, "source") == "PIM" && Required(evt, "target") == "OMS" &&
                Required(data, "legalEntityId") == sourceLegalEntity && version > 0 &&
                (withdrawn ? effectiveUntil > effective : Required(data, "status") == "ACTIVE" && effectiveUntil is null),
                "Invalid H03 envelope.");
            if (sourceLegalEntity != config["PimIntegration:SourceLegalEntityId"] || sourceShop != config["PimIntegration:SourceShopId"])
                return Results.StatusCode(403);

            var normalizedChannel = channel == "D2C" ? "WEBSITE" : channel;
            return store.Write(state =>
            {
                var shop = state.Shops.Find(s => s.Id == config["PimIntegration:TargetShopId"]);
                if (shop is null || shop.Channel != normalizedChannel) return Results.StatusCode(403);

                var command = $"h03:{shop.Id}:{key}";
                var fingerprint = Convert.ToHexString(Digest(JsonSerializer.Serialize(new
                {
                    sourceLegalEntity, sourceShop, channel, listing, variant, pimSkuId, sku, uom, version, effective, effectiveUntil, withdrawn
                }, Store.Json)));
                var previous = state.Commands.Find(item => item.Key == command);
                if (previous is not null)
                {
                    Domain.Require(previous.Fingerprint == fingerprint, "H03 key already used with different data.", 409);
                    return Results.Ok(new { messageId });
                }
                Domain.Require(!state.Settings.Frozen, "OMS is frozen.", 409);
                var existingSku = state.Skus.Find(item => item.LegalEntityId == shop.LegalEntityId && item.SkuId == sku);
                Domain.Require(existingSku is null || existingSku.Uom == uom, "H03 SKU unit conflicts with the catalog.", 409);
                var index = state.Mappings.FindIndex(item => item.ShopId == shop.Id && item.ListingId == listing &&
                    item.VariantId == variant && item.MappingVersion == version);
                var mapping = new Mapping(shop.Id, listing, variant, sku, version, effective.ToString("O"),
                    effectiveUntil?.ToString("O"), pimSkuId);
                if (index >= 0)
                {
                    var existing = state.Mappings[index];
                    Domain.Require(existing.SkuId == sku && (existing.PimProductId is null || existing.PimProductId == pimSkuId) &&
                        DateTimeOffset.Parse(existing.EffectiveAt) == effective &&
                        (effectiveUntil is null || existing.EffectiveUntil is null || DateTimeOffset.Parse(existing.EffectiveUntil) == effectiveUntil),
                        "H03 conflicts with the existing mapping version.", 409);
                    // A delayed ACTIVE must not reopen a mapping already withdrawn.
                    state.Mappings[index] = mapping with { EffectiveUntil = mapping.EffectiveUntil ?? existing.EffectiveUntil };
                }
                else state.Mappings.Add(mapping);
                if (existingSku is null) state.Skus.Add(new(shop.LegalEntityId, sku, productName, uom, false));
                state.Commands.Add(new(command, fingerprint, JsonSerializer.SerializeToElement(new { messageId }, Store.Json)));
                return Results.Ok(new { messageId });
            });
        }
        catch (Exception error) when (error is KeyNotFoundException or FormatException or InvalidOperationException)
        {
            return Results.BadRequest(new { error = "Invalid H03 payload." });
        }
    }

    private static string Required(JsonElement node, string name)
    {
        var value = node.GetProperty(name).GetString();
        if (string.IsNullOrWhiteSpace(value) || value.Length > 256) throw new FormatException(name);
        return value;
    }

    private static byte[] Digest(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
}
