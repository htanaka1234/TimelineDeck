using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Windows.Security.Cryptography;
using Windows.Security.Cryptography.DataProtection;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // Only reuse a layout emitted by our trusted shell for the exact validated
    // settings, account scope and viewport. Never navigate from imported layout data.
    string LayoutFile => Path.Combine(folder, "startup-layout.bin");
    bool CanCache => this == Root && !fixtures && !AccountTest && (!StorageTest || StartTest && args.Contains("--priority")) &&
        paths.profile == folder && paths.session == folder && cleanup.Count == 0 && startView != null;
    string LayoutKey(JsonObject model) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        $"{typeof(Program).Module.ModuleVersionId}:{scope}:{Width}:{Height}:{Scale}:{Maximized}:{model.ToJsonString()}")));

    Task cacheWrite = Task.CompletedTask;
    string? validatedKey;
    JsonObject? earlyLayout;
    readonly List<Message> deferred = [];
    readonly TaskCompletionSource firstNavigated = new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly TaskCompletionSource fourFrames = new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly TaskCompletionSource shellReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly HashSet<Tile> paintedTiles = [];

    static bool FourColumns(JsonObject layout) => layout["mounts"] is JsonArray { Count: 4 } mounts &&
        mounts.All(m => m?["mode"]?.ToString() == "column" && m["sharedTimeline"] == null && m["box"] is JsonObject &&
            m["url"]?.ToString() is string url && IsGuestUrl(url));

    async Task SaveLayout(JsonObject layout)
    {
        try
        {
            var record = new JsonObject { ["key"] = validatedKey, ["layout"] = layout.DeepClone(), ["model"] = state.DeepClone() };
            var data = CryptographicBuffer.CreateFromByteArray(Encoding.UTF8.GetBytes(record.ToJsonString()));
            var encrypted = await new DataProtectionProvider("LOCAL=user").ProtectAsync(data);
            CryptographicBuffer.CopyToByteArray(encrypted, out var bytes);
            if (!closed) await File.WriteAllBytesAsync(LayoutFile, bytes);
        }
        catch (Exception ex) { if (StartTest) throw; System.Diagnostics.Debug.WriteLine(ex.Message); }
    }

    async Task<JsonObject?> ReadLayout()
    {
        if (!CanCache || startup == null || !File.Exists(LayoutFile)) return null;
        try
        {
            if (new FileInfo(LayoutFile).Length > 4 * 1024 * 1024) return null;
            var bytes = await File.ReadAllBytesAsync(LayoutFile);
            var data = await new DataProtectionProvider().UnprotectAsync(CryptographicBuffer.CreateFromByteArray(bytes));
            CryptographicBuffer.CopyToByteArray(data, out var plain);
            var record = JsonNode.Parse(plain);
            if (!closed && record?["key"]?.ToString() == LayoutKey(startup) && record["layout"] is JsonObject layout &&
                FourColumns(layout) && layout["deck"]?.ToString() == startup["active"]?.ToString() &&
                record["model"] is JsonObject model)
            {
                state = model;
                return layout;
            }
            Mark("layoutMiss");
        }
        catch (Exception ex) { Mark("layoutError"); System.Diagnostics.Debug.WriteLine(ex.Message); }
        return null;
    }

    async Task PrioritizeTiles(JsonObject layout)
    {
        deck = (string)state["active"]!;
        earlyLayout = layout;
        ValidateFirstColumn();
        if (firstColumn == null) { earlyLayout = null; return; }
        var timeout = Task.Delay(1500);
        if (await Task.WhenAny(firstNavigated.Task, timeout) != firstNavigated.Task || closed) return;
        Sync(layout);
        if (tiles.Count != 4 || await Task.WhenAny(fourFrames.Task, timeout) != fourFrames.Task || closed) return;
        // The compositor can still be raising the last child when its frame
        // message arrives. Use the same deadline for occlusion and slow pages.
        while (!closed && !timeout.IsCompleted && tiles.Count == 4)
        {
            if (tiles.Values.All(t => t.Exposed && t.Ready && t.View.IsOnTop()))
            {
                Mark("fourVisible");
                break;
            }
            await Task.Delay(15);
        }
    }

    void ShellLayout(JsonObject layout)
    {
        Sync(layout);
        if (layout["deck"]?.ToString() != deck || shellReady.Task.IsCompleted) return;
        if (earlyLayout != null && JsonNode.DeepEquals(layout, earlyLayout)) Mark("layoutChecked");
        else if (validatedKey != null && CanCache && FourColumns(layout) && tiles.Count == 4 && tiles.Values.All(t => t.Exposed))
            cacheWrite = SaveLayout(layout);
        earlyLayout = null;
        paintedTiles.Clear();
        shellReady.TrySetResult();
        foreach (var message in deferred) Send(message);
        deferred.Clear();
    }
}
