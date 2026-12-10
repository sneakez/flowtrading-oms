using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.AspNetCore.Identity;

namespace NexusOms;

public sealed class Store
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string connectionString;
    private readonly List<LocalUser>? configuredUsers;
    public Store(string path, List<Shop>? configuredShops = null, List<LocalUser>? configuredUsers = null)
    {
        this.configuredUsers = configuredUsers;
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        connectionString = new SqliteConnectionStringBuilder { DataSource = path, DefaultTimeout = 30 }.ToString();
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);";
        cmd.ExecuteNonQuery();
        cmd.CommandText = "INSERT OR IGNORE INTO app_state VALUES(1,$json)";
        var initialState = configuredShops is null ? Seed() : new State { Shops = configuredShops };
        cmd.Parameters.AddWithValue("$json", JsonSerializer.Serialize(initialState, Json));
        cmd.ExecuteNonQuery();
        if (configuredShops is not null && !Read(state => state.Shops.OrderBy(shop => shop.Id).SequenceEqual(configuredShops.OrderBy(shop => shop.Id))))
            throw new InvalidOperationException("Configured OMS shops differ from the persisted shops. Use a fresh production volume or migrate shop definitions before starting.");
    }
    private SqliteConnection Open()
    {
        var db = new SqliteConnection(connectionString);
        db.Open();
        return db;
    }
    public T Read<T>(Func<State, T> read)
    {
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT json FROM app_state WHERE id=1";
        return read(LoadState((string)cmd.ExecuteScalar()!));
    }
    public T Write<T>(Func<State, T> mutate)
    {
        using var db = Open();
        // ponytail: one transactional aggregate for a small local prototype. Normalize tables before scaling data/load.
        using var tx = db.BeginTransaction(deferred: false);
        using var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT json FROM app_state WHERE id=1";
        var state = LoadState((string)cmd.ExecuteScalar()!);
        var result = mutate(state);
        if (configuredUsers is not null) state.Users = [];
        cmd.CommandText = "UPDATE app_state SET json=$json WHERE id=1";
        cmd.Parameters.AddWithValue("$json", JsonSerializer.Serialize(state, Json));
        cmd.ExecuteNonQuery();
        tx.Commit();
        return result;
    }
    private State LoadState(string json)
    {
        var state = JsonSerializer.Deserialize<State>(json, Json)!;
        if (configuredUsers is not null) state.Users = configuredUsers;
        return state;
    }
    private static State Seed()
    {
        var state = new State();
        state.Shops = [new("SHOP-DEMO", "TikTok · Dữ liệu mẫu", "TIKTOK", "LE-DEMO", "WH-DEMO"),
            new("SHOP-SHOPEE", "Shopee · Dữ liệu mẫu", "SHOPEE", "LE-DEMO", "WH-DEMO"),
            new("SHOP-D2C", "Website · Dữ liệu mẫu", "WEBSITE", "LE-DEMO", "WH-DEMO"),
            new("SHOP-B", "Shop B · Kiểm thử scope", "TIKTOK", "LE-B", "WH-B")];
        string[] normalShops = ["SHOP-DEMO", "SHOP-SHOPEE", "SHOP-D2C"];
        var hasher = new PasswordHasher<string>();
        state.Users = new[] { ("admin", "Quản trị local", "admin", normalShops),
            ("checker", "Người kiểm duyệt", "checker", normalShops),
            ("ops", "Vận hành", "ops", normalShops), ("viewer", "Chỉ xem", "viewer", normalShops),
            ("shopb", "Người xem shop B", "viewer", new[] { "SHOP-B" }) }
            .Select(u => new LocalUser(u.Item1, u.Item2, u.Item3, hasher.HashPassword(u.Item1, "LocalOms!2026"), u.Item4)).ToList();
        // Empty operational data; samples are imported explicitly by the user.
        return state;
    }
}
