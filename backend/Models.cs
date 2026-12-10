using System.Text.Json;

namespace NexusOms;

public class State
{
    public List<LocalUser> Users { get; set; } = [];
    public List<Shop> Shops { get; set; } = [];
    public List<Sku> Skus { get; set; } = [];
    public List<Mapping> Mappings { get; set; } = [];
    public List<Stock> Stocks { get; set; } = [];
    public List<Order> Orders { get; set; } = [];
    public List<Batch> Batches { get; set; } = [];
    public List<Case> Cases { get; set; } = [];
    public List<Journal> Events { get; set; } = [];
    public List<CommandResult> Commands { get; set; } = [];
    public List<StockEntry> StockEntries { get; set; } = [];
    public List<OutboxMessage> Outbox { get; set; } = [];
    public Settings Settings { get; set; } = new();
}
public record LocalUser(string Id, string Name, string Role, string PasswordHash, string[] ShopIds);
public record Shop(string Id, string Name, string Channel, string LegalEntityId, string WarehouseId);
public record Sku(string LegalEntityId, string SkuId, string Name, string Uom, bool SerialRequired);
public record Mapping(string ShopId, string ListingId, string VariantId, string SkuId, int MappingVersion, string EffectiveAt,
    string? EffectiveUntil = null, string? PimProductId = null)
{
    public bool IsEffectiveAt(DateTimeOffset date) => DateTimeOffset.Parse(EffectiveAt) <= date &&
        (EffectiveUntil is null || DateTimeOffset.Parse(EffectiveUntil) > date);
}
public class Stock
{
    public string LegalEntityId { get; set; } = "";
    public string WarehouseId { get; set; } = "";
    public string SkuId { get; set; } = "";
    public decimal SellablePhysical { get; set; }
    public decimal NonSellablePhysical { get; set; }
    public decimal Reserved { get; set; }
    public decimal Buffer { get; set; }
    public string SnapshotAt { get; set; } = "";
    public decimal Atp => Math.Max(0, SellablePhysical - Reserved - Buffer);
}
public class Order
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string ShopId { get; set; } = "";
    public string SourceOrderId { get; set; } = "";
    public int SourceRevision { get; set; }
    public string SourceState { get; set; } = "";
    public string SourceFingerprint { get; set; } = "";
    public string OrderAt { get; set; } = "";
    public string BatchId { get; set; } = "";
    public int Version { get; set; } = 1;
    public string Status { get; set; } = "Ready";
    public string PackageState { get; set; } = "UNRELEASED";
    public string PaymentState { get; set; } = "Unknown";
    public string HoldReason { get; set; } = "";
    public string ReservationId { get; set; } = "";
    public string ReservationState { get; set; } = "None";
    public string? ReservationExpiresAt { get; set; }
    public string ReleaseId { get; set; } = "";
    public int ReleaseVersion { get; set; }
    public string ReleasedBy { get; set; } = "";
    public Dictionary<string, string>? WarehouseLocations { get; set; }
    public string DeadlineAt { get; set; } = "";
    public bool CancelPending { get; set; }
    public bool HoldAcknowledged { get; set; }
    public List<OrderLine> Lines { get; set; } = [];
}
public record OrderLine(string SourceLineId, string ListingId, string VariantId, string SkuId, int MappingVersion,
    string Uom, bool SerialRequired, decimal Qty, long NetMinor, string Currency);
public class Batch
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string ShopId { get; set; } = "";
    public string Kind { get; set; } = "orders";
    public string Source { get; set; } = "CSV";
    public string FileName { get; set; } = "";
    public string Checksum { get; set; } = "";
    public string CreatedAt { get; set; } = Domain.Now();
    public string? CommittedAt { get; set; }
    public string OriginalBatchId { get; set; } = "";
    public string PeriodFrom { get; set; } = "";
    public string PeriodTo { get; set; } = "";
    public string RawCsv { get; set; } = "";
    public List<ImportRow> Rows { get; set; } = [];
}
public class ImportRow
{
    public int RowNumber { get; set; }
    public Dictionary<string, string> Data { get; set; } = [];
    public string Classification { get; set; } = "accepted";
    public string Reason { get; set; } = "";
    public string? OrderId { get; set; }
}
public class Case
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string ShopId { get; set; } = "";
    public string OrderId { get; set; } = "";
    public string BatchId { get; set; } = "";
    public string Reason { get; set; } = "";
    public string Owner { get; set; } = "";
    public string DueAt { get; set; } = DateTimeOffset.UtcNow.AddDays(1).ToString("O");
    public string Status { get; set; } = "Open";
    public string Evidence { get; set; } = "";
    public string ProposedAction { get; set; } = "";
    public string ProposedBy { get; set; } = "";
    public string VerifiedOutcome { get; set; } = "";
    public string ApprovedBy { get; set; } = "";
    public int Version { get; set; } = 1;
}
public record Journal(string Id, string ShopId, string AggregateId, string Type, string Actor, string Source,
    string OccurredAt, string RecordedAt, int Version, string CorrelationId, string Decision, string Evidence);
public record CommandResult(string Key, string Fingerprint, JsonElement Result);
public record StockEntry(string Id, string ShopId, string OrderId, string SkuId, string Action,
    decimal Qty, string Actor, string At, string Reference);
public record OutboxMessage(string Id, string ShopId, string OrderId, string Type, string CreatedAt,
    string Status, string CorrelationId);
public class Settings
{
    public string Mode { get; set; } = "Local";
    public string Authority { get; set; } = "InventoryLite";
    public bool Frozen { get; set; }
    public int Version { get; set; } = 1;
    public string ProposedBy { get; set; } = "";
    public string Checkpoint { get; set; } = "";
    public string Timezone { get; set; } = "Asia/Ho_Chi_Minh";
}
public record LoginRequest(string Username, string Password);
public record ImportRequest(string Kind, string Csv, string FileName, string PeriodFrom, string PeriodTo,
    string OriginalBatchId = "", string Source = "CSV");
public record ActionRequest(string RequestId, int ExpectedVersion, string Action, string Evidence = "",
    string OccurredAt = "", int SourceRevision = 0, string SourceState = "", string PaymentState = "",
    string Reason = "", bool Prepay = false);
public record CaseRequest(string RequestId, int ExpectedVersion, string Action, string Owner = "",
    string DueAt = "", string Evidence = "", string ProposedAction = "", string VerifiedOutcome = "");
public record ConfigRequest(string RequestId, int ExpectedVersion, string Action, string Checkpoint = "");
public class ApiError(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}
