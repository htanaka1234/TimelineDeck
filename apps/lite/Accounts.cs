using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    Panels panels = new();
    static readonly JsonObject avatars = new();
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
        var saved = updated.DeepClone();
        if (panel != null && !restore && !OpenIds().Contains(deck))
        {
            var fallback = OpenIds().FirstOrDefault(id => saved["decks"]!.AsArray().Any(d => (string?)d!["id"] == id));
            if (fallback != null) saved["active"] = fallback;
        }
        var data = new JsonObject
        {
            ["state"] = saved,
            ["storage"] = PathValues(next ?? paths),
            ["scope"] = restore ? Guid.NewGuid().ToString() : scope,
            ["retired"] = restore ? new JsonArray() : Ids(retired),
            ["cleanup"] = restore ? new JsonArray() : Ids(cleanup)
        };
        return data.ToJsonString();
    }

    static void ForgetAvatar(string profile)
    {
        var prefix = profile + "/";
        if (avatars.FirstOrDefault(pair => pair.Key.StartsWith(prefix, StringComparison.Ordinal)).Key is { } key)
            avatars.Remove(key);
    }

    static void UpdateAvatar(string profile, string value)
    {
        const string png = "data:image/png;base64,";
        var space = value.IndexOf(' ');
        if (space < 0 || !HandleName(value[..space])) return;
        var src = value[(space + 1)..];
        if (src.Length != 0 && (!src.StartsWith(png, StringComparison.Ordinal) || src.Length == png.Length ||
            src.Any(char.IsWhiteSpace) || !System.Buffers.Text.Base64.IsValid(src.AsSpan(png.Length)))) return;

        var key = profile + "/" + value[..space];
        if ((string?)avatars[key] == src) return;
        ForgetAvatar(profile);
        avatars[key] = src;
        foreach (var host in hosts)
            if (host.Shell != null) host.Emit("signal", new Signal("", "avatar", value, profile));
    }

    async Task Discard(string id, JsonObject updated)
    {
        foreach (var host in hosts) host.RemoveViews(id);
        ForgetAvatar(id);
        retired.Add(id);
        try
        {
            await addonChanges.WaitAsync();
            try
            {
                foreach (var host in hosts.ToArray()) host.CloseExtensionPopup();
                await Profiles.DeleteAsync(sessions, scope + id, Handle);
                Addons.Detach(id);
            }
            finally { addonChanges.Release(); }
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

    async Task<bool> Apply(JsonObject request, string? linkDeck = null)
    {
        if (closed || (parked && linkDeck == null) || restarting || (string?)request["deck"] != deck) return false;
        if (linkDeck != null) request["deck"] = linkDeck;
        var change = request["change"]!;
        var type = (string?)change["type"];
        var register = type == "register" ? (string?)change["profile"]?["id"] : null;
        var remove = type == "remove-profile" ? (string?)change["id"] : null;
        if (type == "register" && (register == null || !panels.CanRegister(register))) return false;
        if (type == "remove-profile" && (remove == null || !Registered(remove))) return false;
        var stamp = revision;
        var json = await Shell.ExecuteScriptAsync($"reduceChange({state.ToJsonString()},{request.ToJsonString()})");
        if (closed || (parked && linkDeck == null) || stamp != revision || Shell.Source != Home || JsonNode.Parse(json) is not JsonObject updated)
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
