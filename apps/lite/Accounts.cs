using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    readonly Panels panels = new();
    // Pending logins are disposable until registration commits. Retry interrupted cleanup at launch.
    static readonly HashSet<string> cleanup = new(), retired = new();
    string AccountFile => Path.Combine(folder, "accounts.json");
    bool AccountTest => args.Contains("--verify-accounts");

    void SaveAccounts(JsonObject updated, StoragePaths? next = null, bool restore = false)
    {
        if (!fixtures) Storage.Write(AccountFile, EncodeAccounts(updated, next, restore), backup: next != null);
    }

    string EncodeAccounts(JsonObject updated, StoragePaths? next = null, bool restore = false)
    {
        static JsonArray Ids(IEnumerable<string> ids) => new(ids.Select(id => (JsonNode)id).ToArray());
        var data = new JsonObject
        {
            ["state"] = updated.DeepClone(),
            ["storage"] = PathValues(next ?? paths),
            ["scope"] = restore ? Guid.NewGuid().ToString() : scope,
            ["retired"] = restore ? new JsonArray() : Ids(retired),
            ["cleanup"] = restore ? new JsonArray() : Ids(cleanup)
        };
        return data.ToJsonString();
    }

    async Task Discard(string id, JsonObject updated)
    {
        foreach (var host in hosts) host.RemoveViews(id);
        retired.Add(id);
        try
        {
            await Profiles.DeleteAsync(sessions, scope + id, Handle);
            cleanup.Remove(id);
            SaveAccounts(updated);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.Message);
            if (!closed) Emit("signal", new Signal("", "clearFailed", ""));
            if (AccountTest) throw;
        }
    }

    void RemoveViews(string id)
    {
        foreach (var (tile, result) in searches.ToArray())
            if (tile.Profile == id) result.Destroy();
        panels.Retire(id);
        foreach (var (key, tile) in tiles.ToArray())
            if (tile.Profile == id) CloseTile(key);
    }

    async Task SetPanel(JsonObject? panel)
    {
        if (restarting) return;
        storage.Reset();
        var pending = panels.Pending;
        if (panel == null) panels.Reset();
        else if (!panels.Open(panel, state)) return;
        if (pending != null && panels.Pending != pending) await Discard(pending, state);
        if (panels.Pending is string id && cleanup.Add(id))
        {
            try { SaveAccounts(state); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                cleanup.Remove(id);
                panels.Reset();
                Emit("signal", new Signal("", "error", ex.Message));
                return;
            }
        }
        if (panel != null) Emit("panel", panel);
    }

    async Task<bool> Apply(JsonObject request)
    {
        if (parked || restarting || (string?)request["deck"] != deck) return false;
        var change = request["change"]!;
        var type = (string?)change["type"];
        var register = type == "register" ? (string?)change["profile"]?["id"] : null;
        var remove = type == "remove-profile" ? (string?)change["id"] : null;
        if (type == "register" && (register == null || !panels.CanRegister(register))) return false;
        if (type == "remove-profile" && (remove == null || !Registered(remove))) return false;
        var stamp = revision;
        var json = await Shell.ExecuteScriptAsync($"reduceChange({state.ToJsonString()},{request.ToJsonString()})");
        if (closed || parked || stamp != revision || Shell.Source != Home || JsonNode.Parse(json) is not JsonObject updated)
            return false;
        if (register != null) cleanup.Remove(register);
        if (remove != null) cleanup.Add(remove);
        try
        {
            SaveAccounts(updated);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            if (register != null) cleanup.Add(register);
            if (remove != null) cleanup.Remove(remove);
            return false;
        }
        state = updated;
        if (DeckIds().Contains(deck)) state["active"] = deck;
        if (register != null) panels.Reset();
        if (remove != null) await Discard(remove, state);
        return true;
    }

    bool Registered(string id) => state["profiles"]!.AsArray().Any(p => (string?)p!["id"] == id);
}
