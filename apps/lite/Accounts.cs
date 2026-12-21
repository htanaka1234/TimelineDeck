using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    readonly Panels panels = new();
    // Pending logins are disposable until registration commits. Retry interrupted cleanup at launch.
    readonly HashSet<string> cleanup = new(), retired = new();
    string AccountFile => Path.Combine(folder, "accounts.json");
    bool AccountTest => args.Contains("--verify-accounts");

    async Task<JsonObject> RestoreAccounts(JsonObject initial)
    {
        if (!File.Exists(AccountFile)) return initial;
        var data = JsonNode.Parse(File.ReadAllBytes(AccountFile))!.AsObject();
        foreach (var id in data["retired"]!.AsArray()) retired.Add((string)id!);
        foreach (var id in data["cleanup"]!.AsArray()) cleanup.Add((string)id!);
        foreach (var id in retired.Concat(cleanup)) panels.Retire(id);
        var saved = data["state"]!.AsObject();
        foreach (var id in cleanup.ToArray()) await Discard(id, saved);
        return saved;
    }

    void SaveAccounts(JsonObject updated)
    {
        if (fixtures) return;
        static JsonArray Ids(IEnumerable<string> ids) => new(ids.Select(id => (JsonNode)id).ToArray());
        var data = new JsonObject
        {
            ["state"] = updated.DeepClone(), ["retired"] = Ids(retired), ["cleanup"] = Ids(cleanup)
        };
        File.WriteAllText(AccountFile + ".tmp", data.ToJsonString());
        File.Move(AccountFile + ".tmp", AccountFile, true);
    }

    async Task Discard(string id, JsonObject updated)
    {
        panels.Retire(id);
        retired.Add(id);
        foreach (var (key, tile) in tiles.ToArray())
            if (tile.Profile == id) CloseTile(key);
        try
        {
            await Profiles.DeleteAsync(env, id, Handle);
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

    async Task SetPanel(JsonObject? panel)
    {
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
        if ((string?)request["deck"] != deck) return false;
        var change = request["change"]!;
        var type = (string?)change["type"];
        var register = type == "register" ? (string?)change["profile"]?["id"] : null;
        var remove = type == "remove-profile" ? (string?)change["id"] : null;
        if (type == "register" && (register == null || !panels.CanRegister(register))) return false;
        if (type == "remove-profile" && (remove == null || !Registered(remove))) return false;
        var stamp = revision;
        var json = await Shell.ExecuteScriptAsync($"reduceChange({state.ToJsonString()},{request.ToJsonString()})");
        if (closed || stamp != revision || Shell.Source != Home || JsonNode.Parse(json) is not JsonObject updated)
            return false;
        if (register != null) cleanup.Remove(register);
        if (remove != null) cleanup.Add(remove);
        try
        {
            if (register != null || remove != null || state["profiles"]!.AsArray().Count > 0) SaveAccounts(updated);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            if (register != null) cleanup.Add(register);
            if (remove != null) cleanup.Remove(remove);
            return false;
        }
        state = updated;
        deck = (string)state["active"]!;
        revision++;
        if (register != null) panels.Reset();
        if (remove != null) await Discard(remove, state);
        return true;
    }

    bool Registered(string id) => state["profiles"]!.AsArray().Any(p => (string?)p!["id"] == id);
}
