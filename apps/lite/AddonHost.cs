using Microsoft.Web.WebView2.Core;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    string AddonRoot => Path.Combine(BrowserFolder(paths.session), "AirExtensions", scope == "" ? "default" : scope);
    Extensions? addons;
    Extensions Addons => Root.addons ??= new Extensions(AddonRoot);
    static readonly SemaphoreSlim addonChanges = new(1);
    static readonly Dictionary<string, string> addonErrors = new();
    static readonly Dictionary<string, string> addonUpdates = new();
    string[] AddonAccounts() => Root.state["profiles"]!.AsArray().Select(p => (string)p!["id"]!).ToArray();

    string AddonPath(JsonObject entry) => Path.Combine(AddonRoot, Guid.ParseExact((string)entry["copy"]!, "N").ToString("N"));

    JsonArray ListAddons()
    {
        var result = new JsonArray();
        foreach (var key in Addons.Keys)
        {
            var entry = Addons.Entry(key);
            var item = new JsonObject
            {
                ["key"] = key, ["name"] = (string)entry["name"]!, ["version"] = (string)entry["version"]!,
                ["permissions"] = (string)entry["permissions"]!, ["options"] = entry["options"] != null,
                ["profiles"] = entry["profiles"]!.DeepClone(), ["defaultOn"] = (bool)entry["defaultOn"]!,
                ["autoUpdate"] = (bool?)entry["autoUpdate"] == true,
                ["accountActions"] = new JsonObject()
            };
            foreach (var property in new[] { "repo", "storeId", "store" })
                if (entry[property] != null) item[property] = entry[property]!.DeepClone();
            if (addonErrors.TryGetValue(key, out var error)) item["error"] = error;
            if (addonUpdates.TryGetValue(key, out var version)) item["available"] = version;
            if ((bool?)entry["blocker"] == true) item["feedback"] = (bool?)entry["feedback"] == true;
            if (entry["popup"] != null || entry["options"] != null || item["feedback"] != null)
                foreach (var (profile, id) in entry["ids"]!.AsObject())
                {
                    if (!Addons.Enabled(key, profile)) continue;
                    var action = new JsonObject { ["id"] = (string)id!, ["popup"] = entry["popup"] != null };
                    if (entry["icon"] != null) action["icon"] = entry["icon"]!.DeepClone();
                    if (profile == Extensions.WebProfile) item["webAction"] = action;
                    else item["accountActions"]![profile] = action;
                }
            result.Add((JsonNode)item);
        }
        return result;
    }

    JsonArray PublishAddons()
    {
        var list = ListAddons();
        var signal = new Signal("", "addons", list.ToJsonString());
        foreach (var host in hosts.Where(h => h.Shell != null && !h.closed))
        {
            host.Emit("signal", signal);
            foreach (var (id, tile) in host.tiles)
                if (tile.Web && tile.Ready) host.TrackBlocks(id, tile);
        }
        return list;
    }

    async Task WithAddonProfile(string profile, Func<CoreWebView2Profile, Task> apply)
    {
        var logical = profile == Extensions.WebProfile ? "" : profile;
        var tile = hosts.SelectMany(h => h.tiles.Values).FirstOrDefault(t => t.Profile == logical && t.Ready && t.View.Controller != null);
        if (tile != null) { await apply(tile.Browser.Profile); return; }
        var view = new TileWindow(Handle);
        try
        {
            await view.InitializeAsync(sessions, logical == "" ? "web:" + scope : scope + logical);
            await apply(view.Controller!.CoreWebView2.Profile);
        }
        finally { view.Close(); }
    }

    async Task ApplyAddon(JsonObject entry, string profile, CoreWebView2Profile native, bool enabled, bool remove = false)
    {
        var ids = entry["ids"]!.AsObject();
        var installed = await native.GetBrowserExtensionsAsync();
        var found = installed.FirstOrDefault(i => i.Id == (string?)ids[profile]);
        if (remove)
        {
            if (found != null) await found.RemoveAsync();
            ids.Remove(profile);
            (entry["tabs"] as JsonObject)?.Remove(profile);
            return;
        }
        // Reload extensions installed by older versions of Air to add the tab helper.
        var tabs = (entry["tabs"] ??= new JsonObject()).AsObject();
        if (enabled && (found == null || tabs[profile] == null))
        {
            ExtensionPackage.AddTabHelper(AddonPath(entry), await TabHelper());
            found = await native.AddBrowserExtensionAsync(AddonPath(entry));
            ids[profile] = found.Id;
            tabs[profile] = true;
        }
        if (found != null && found.IsEnabled != enabled) await found.EnableAsync(enabled);
    }

    async Task AttachAddons(string profile, CoreWebView2Profile native)
    {
        if (!Addons.Keys.Any(k => Addons.Enabled(k, profile) || Addons.Entry(k)["ids"]?[profile] != null)) return;
        await addonChanges.WaitAsync();
        try
        {
            var changed = false;
            foreach (var key in Addons.Keys.ToArray())
            {
                var current = Addons.Entry(key);
                var enabled = Addons.Enabled(key, profile);
                if (!enabled && current["ids"]?[profile] == null) continue;
                var next = current.DeepClone().AsObject();
                try
                {
                    await ApplyAddon(next, profile, native, enabled);
                    if (JsonNode.DeepEquals(current, next)) continue;
                    try { Addons.Put(key, next); }
                    catch
                    {
                        if (current["ids"]?[profile] == null) await ApplyAddon(next, profile, native, false, true);
                        throw;
                    }
                    changed = true;
                }
                catch (Exception ex) { addonErrors[key] = ex.Message; changed = true; }
            }
            if (changed) PublishAddons();
        }
        finally { addonChanges.Release(); }
    }

    async Task ReplaceAddon(string key, JsonObject? next)
    {
        var old = Addons.Keys.Contains(key) ? Addons.Entry(key).DeepClone().AsObject() : null;
        if (old == null) { Addons.Put(key, next!); return; }
        foreach (var h in hosts.ToArray()) h.CloseExtensionPopup();
        var profiles = old["ids"]!.AsObject().Select(p => p.Key).ToArray();
        var touched = new List<string>();
        try
        {
            foreach (var profile in profiles)
            {
                await WithAddonProfile(profile, async native =>
                {
                    touched.Add(profile);
                    await ApplyAddon(old, profile, native, false, true);
                    if (next != null) await ApplyAddon(next, profile, native, Addons.Enabled(key, profile));
                });
            }
            if (next == null) await Addons.Remove(key, true, () => Task.CompletedTask);
            else Addons.Put(key, next);
        }
        catch
        {
            foreach (var profile in touched)
                await WithAddonProfile(profile, async native =>
                {
                    if (next != null) await ApplyAddon(next, profile, native, false, true);
                    await ApplyAddon(old, profile, native, Addons.Enabled(key, profile));
                });
            Addons.Put(key, old);
            throw;
        }
        DeleteAddonCopy(AddonPath(old));
    }

    async Task<JsonArray> ManageAddons(JsonObject request)
    {
        var action = (string)request["action"]!;
        var key = (string?)request["key"] ?? "";
        var profile = (string?)request["profile"] ?? "";
        if (action == "list") return ListAddons();
        await addonChanges.WaitAsync();
        try
        {
            if (closed || restarting) return ListAddons();
            await Task.Yield();
            if (action is "folder" or "install")
            {
                await InstallAddon(action == "folder" ? null : key);
                return PublishAddons();
            }
            if (!Addons.Keys.Contains(key)) throw new InvalidDataException();
            var entry = Addons.Entry(key);
            var value = (bool?)request["value"] == true;
            switch (action)
            {
                case "default":
                    Addons.SetDefault(key, value, AddonAccounts());
                    break;
                case "toggle":
                    if (profile != Extensions.WebProfile && !Root.Registered(profile)) throw new InvalidDataException();
                    foreach (var host in hosts.ToArray()) host.CloseExtensionPopup();
                    var next = entry.DeepClone().AsObject();
                    await WithAddonProfile(profile, async native =>
                    {
                        await ApplyAddon(next, profile, native, value);
                        next["profiles"]![profile] = value;
                        try { Addons.Put(key, next); }
                        catch
                        {
                            await ApplyAddon(next, profile, native, Addons.Enabled(key, profile), entry["ids"]?[profile] == null);
                            throw;
                        }
                    });
                    addonErrors.Remove(key);
                    break;
                case "popup":
                case "options":
                    Tile? tile = null;
                    if (action == "popup")
                    {
                        if (!tiles.TryGetValue((string)request["tile"]!, out tile) || !tile.Web || !tile.Exposed || !tile.Ready)
                            throw new InvalidOperationException();
                        profile = tile.Profile == "" ? Extensions.WebProfile : tile.Profile;
                    }
                    if (!Addons.Enabled(key, profile) || entry["ids"]?[profile] is not JsonValue id ||
                        entry[action] is not JsonValue page) throw new InvalidOperationException();
                    var manifest = JsonNode.Parse(Storage.Read(Path.Combine(AddonPath(entry), "manifest.json")))!.AsObject();
                    await ShowExtension(profile, new((string)id!, manifest, (string?)entry["storeId"]), (string)page!, tile,
                        request["anchor"] as JsonObject);
                    return ListAddons();
                case "remove":
                    var removePrompt = English
                        ? $"Remove extension “{(string)entry["name"]!}”?\nIt will be removed from all accounts and Web tiles. This cannot be undone."
                        : $"拡張機能「{(string)entry["name"]!}」を削除しますか？\nすべてのアカウントと Webタイルから外され、元に戻せません。";
                    if (ConfirmAddon(removePrompt))
                        await ReplaceAddon(key, null);
                    break;
                case "check":
                case "update":
                    await InstallAddon((string)entry["source"]!, key, action == "check");
                    break;
                case "feedback" when (bool?)entry["blocker"] == true:
                case "autoUpdate":
                    var changed = entry.DeepClone().AsObject();
                    changed[action] = value;
                    Addons.Put(key, changed);
                    break;
                default: throw new InvalidDataException();
            }
            return PublishAddons();
        }
        finally { addonChanges.Release(); }
    }
}
