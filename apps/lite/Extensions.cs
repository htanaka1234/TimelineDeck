using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

// The host supplies installed extension keys and logical account IDs, never
// WebView2's scoped profile names. Web tiles opt in separately.
sealed class Extensions
{
    public const string WebProfile = "web";
    readonly string file;
    JsonObject settings = new();
    public IEnumerable<string> Keys => settings.Where(p => p.Value?["copy"] != null).Select(p => p.Key);
    public JsonObject Entry(string key) => settings[key]!.AsObject();
    public void Put(string key, JsonObject entry)
    {
        var next = settings.DeepClone().AsObject();
        next[key] = entry.DeepClone();
        Save(next);
    }

    public Extensions(string folder)
    {
        file = Path.Combine(folder, "extensions.json");
        try { settings = JsonNode.Parse(Storage.Read(file))?.AsObject() ?? throw new InvalidDataException(); }
        catch (FileNotFoundException) { }
        catch (DirectoryNotFoundException) { }
    }

    public bool Enabled(string key, string profile) =>
        settings[key]?["profiles"]?[profile]?.GetValue<bool>() ??
        (profile != WebProfile && (settings[key]?["defaultOn"]?.GetValue<bool>() ?? true));

    void Save(JsonObject next)
    {
        Storage.Write(file, next.ToJsonString());
        settings = next;
    }

    void Change(string key, Action<JsonObject, JsonObject> edit)
    {
        var next = settings.DeepClone().AsObject();
        var state = (next[key] ??= new JsonObject()).AsObject();
        var profiles = (state["profiles"] ??= new JsonObject()).AsObject();
        edit(state, profiles);
        Save(next);
    }

    public void SetDefault(string key, bool enabled, IEnumerable<string> profiles) =>
        Change(key, (state, overrides) =>
        {
            foreach (var id in profiles)
                if (id != WebProfile) overrides[id] ??= Enabled(key, id);
            state["defaultOn"] = enabled;
        });

    public void SetEnabled(string key, string profile, bool enabled) =>
        Change(key, (_, overrides) => overrides[profile] = enabled);

    public void Detach(string profile)
    {
        var next = settings.DeepClone().AsObject();
        bool changed = false;
        foreach (var entry in next)
        {
            if (entry.Value?["profiles"] is JsonObject overrides) changed |= overrides.Remove(profile);
            if (entry.Value?["ids"] is JsonObject ids) changed |= ids.Remove(profile);
            if (entry.Value?["tabs"] is JsonObject tabs) changed |= tabs.Remove(profile);
        }
        if (changed) Save(next);
    }

    public async Task<bool> Remove(string key, bool confirmed, Func<Task> uninstall)
    {
        if (!confirmed) return false;
        await uninstall();
        var next = settings.DeepClone().AsObject();
        if (next.Remove(key)) Save(next);
        return true;
    }
}
