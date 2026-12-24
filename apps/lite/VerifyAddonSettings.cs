using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyAddonToolbar(Tile red)
    {
        var dir = Directory.CreateDirectory(Path.Combine(folder, "toolbar-test")).FullName;
        File.WriteAllText(Path.Combine(dir, "manifest.json"), """
            {"manifest_version":3,"name":"Toolbar test","version":"1.0",
             "action":{"default_popup":"popup.html"},"permissions":["declarativeNetRequest","tabs","storage"],
             "content_scripts":[{"matches":["http://127.0.0.1/*"],"js":["translate.js"]}],
             "declarative_net_request":{"rule_resources":[{"id":"test","enabled":true,"path":"rules.json"}]}}
            """);
        File.WriteAllText(Path.Combine(dir, "rules.json"), """
            [{"id":1,"priority":1,"action":{"type":"block"},"condition":{"urlFilter":"/air-blocked","resourceTypes":["image"]}}]
            """);
        File.WriteAllText(Path.Combine(dir, "popup.html"), "<title>Toolbar test</title>");
        File.WriteAllText(Path.Combine(dir, "translate.js"), """
            let isTranslated = false
            chrome.runtime.onMessage.addListener(({action}, sender, reply) => {
              if (action !== 'getPageTranslateState') isTranslated = action === 'enableTranslatePage'
              reply({isTranslated})
            })
            """);
        selections.Enqueue("toolbar-test");
        approveAddonTest = true;
        await ManageAddons(new() { ["action"] = "folder" });
        var key = Addons.Keys.Single();
        await ManageAddons(new() { ["action"] = "toggle", ["key"] = key, ["profile"] = "web", ["value"] = true });
        await ManageAddons(new() { ["action"] = "feedback", ["key"] = key, ["value"] = true });
        const string button = "document.querySelector('.web-actions button[aria-label=\"Toolbar test\"]')";
        await Until("toolbar extension", async () => await Shell.ExecuteScriptAsync("!!" + button) == "true");
        await red.Browser.ExecuteScriptAsync("new Image().src='/air-blocked'");
        await Until("local block count", async () => await Shell.ExecuteScriptAsync(button + ".textContent==='1'") == "true");
        await Until("only red counted", async () => await Shell.ExecuteScriptAsync("document.querySelectorAll('.web-badge').length===1") == "true");
        var previous = red.Navigation;
        red.Browser.Reload();
        await Until("reload for extension", () => Task.FromResult(red.Navigation != previous && red.Loaded));
        var id = (string)Addons.Entry(key)["ids"]!["web"]!;
        if (await Translation(red, id, null) != false || await Translation(red, id, true) != true ||
            await Translation(red, id, false) != false) throw new Exception("Translation messaging failed");
        await Shell.ExecuteScriptAsync(button + ".click()");
        await Until("toolbar popup", () => Task.FromResult(extensionPopupTarget == red &&
            extensionPopup?.View.Controller?.CoreWebView2.DocumentTitle == "Toolbar test"));
        // Extensions installed before the tab helper existed must keep their ID and stored data.
        await RunScript(extensionPopup!.View.Controller!.CoreWebView2, "chrome.storage.local.set({kept: 'yes'})");
        foreach (var host in hosts.ToArray()) host.CloseExtensionPopup();
        var old = Addons.Entry(key).DeepClone().AsObject();
        old.Remove("tabs");
        Addons.Put(key, old);
        File.Delete(Path.Combine(AddonPath(old), "timelinedeck-tab.js"));
        await AttachAddons(Extensions.WebProfile, red.Browser.Profile);
        if ((string?)Addons.Entry(key)["ids"]!["web"] != id || Addons.Entry(key)["tabs"]?["web"] == null ||
            !File.Exists(Path.Combine(AddonPath(old), "timelinedeck-tab.js"))) throw new Exception("Extension was not upgraded");
        await Shell.ExecuteScriptAsync(button + ".click()");
        await Until("upgraded popup", () => Task.FromResult(extensionPopupTarget == red &&
            extensionPopup?.View.Controller?.CoreWebView2.DocumentTitle == "Toolbar test"));
        if ((string?)await RunScript(extensionPopup!.View.Controller!.CoreWebView2,
            "chrome.storage.local.get('kept').then(data => data.kept)") != "yes") throw new Exception("Lost extension data on upgrade");
        await ManageAddons(new() { ["action"] = "remove", ["key"] = key });
        await Until("toolbar removal", async () => extensionPopup == null && await Shell.ExecuteScriptAsync("!" + button) == "true");
        approveAddonTest = false;
        Log("addon-toolbar");
    }

    async Task VerifyAddonSettings(string alice, string bob)
    {
        var dir = Directory.CreateDirectory(Path.Combine(folder, "local-addon")).FullName;
        File.WriteAllText(Path.Combine(dir, "manifest.json"), """
            {"manifest_version":3,"name":"Air local test","version":"1.0",
             "content_scripts":[{"matches":["https://x.com/*"],"js":["test.js"]}]}
            """);
        File.WriteAllText(Path.Combine(dir, "test.js"), "document.body.dataset.airAddon = 'yes'");
        await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:4})");
        var settings = await WaitPanel("settings");
        Task Check(string js) => Until(js, async () => await settings.Shell.ExecuteScriptAsync(js) == "true");
        const string pick = "document.querySelector('.settings-body button.secondary')";
        await Check("!!" + pick);
        settings.approveAddonTest = true;
        selections.Enqueue("local-addon");
        await settings.Shell.ExecuteScriptAsync(pick + ".click()");
        await Check("document.querySelector('.addon strong')?.textContent.includes('Air local test')");
        var key = Addons.Keys.Single();
        if (Addons.Enabled(key, alice) || Addons.Enabled(key, bob) || Addons.Enabled(key, Extensions.WebProfile))
            throw new Exception("Extension enabled without consent");
        const string switches = "document.querySelectorAll('.addon input')";
        async Task Toggle(int index)
        {
            var input = $"{switches}[{index}]";
            await Check("!" + input + ".disabled");
            await settings.Shell.ExecuteScriptAsync(input + ".click()");
            await Check(input + ".checked && !" + input + ".disabled");
        }
        await Toggle(0);
        await Until("Alice enabled", async () => Addons.Enabled(key, alice) ||
            await settings.Shell.ExecuteScriptAsync("!!document.querySelector('.settings-body .error')") == "true");
        if (!Addons.Enabled(key, alice)) throw new Exception(await settings.Shell.ExecuteScriptAsync("document.querySelector('.settings-body .error').textContent"));
        await Toggle(3);
        await Until("new account default", () => Task.FromResult(Addons.Enabled(key, "new")));
        if (Addons.Enabled(key, bob)) throw new Exception("Default changed an existing account");
        settings.ClosePanel();
        await WaitPanelClosed("settings");
        await CheckAddonProfiles(alice, bob);
        Log("addon-settings");
    }

    async Task CheckAddonProfiles(string alice, string bob)
    {
        foreach (var profile in new[] { alice, bob })
        {
            var tile = tiles.Values.First(t => t.Profile == profile);
            var before = tile.Navigation;
            tile.Browser.Reload();
            await Until("extension page", async () => tile.Navigation != before && tile.Ready &&
                await tile.Browser.ExecuteScriptAsync("document.readyState==='complete' && !!document.body.dataset.account") == "true");
            var installed = await tile.Browser.Profile.GetBrowserExtensionsAsync();
            var expected = profile == alice;
            if (installed.Any(e => e.Name == "Air local test" && e.IsEnabled) != expected)
                throw new Exception("Unexpected extension profile");
            await Until("content script " + profile, async () =>
                await tile.Browser.ExecuteScriptAsync("document.body.dataset.airAddon==='yes'") == (expected ? "true" : "false"));
        }
    }

    async Task VerifyAddonRemoval(string alice, string bob)
    {
        var key = Addons.Keys.Single();
        var entry = Addons.Entry(key);
        var path = AddonPath(entry);
        if (entry["profiles"]![alice] != null || entry["ids"]![alice] != null || Addons.Enabled(key, bob))
            throw new Exception("Stale account in extension preferences");
        await ManageAddons(new() { ["action"] = "toggle", ["key"] = key, ["profile"] = bob, ["value"] = true });
        var request = new JsonObject { ["action"] = "remove", ["key"] = key };
        await ManageAddons(request);
        var profile = tiles.Values.First(t => t.Profile == bob).Browser.Profile;
        if (!Directory.Exists(path) || !(await profile.GetBrowserExtensionsAsync()).Any(e => e.Name == "Air local test" && e.IsEnabled))
            throw new Exception("Cancelled removal changed installed files");
        var current = Addons.Entry(key);
        var next = current.DeepClone().AsObject();
        next["copy"] = Guid.NewGuid().ToString("N");
        next["ids"] = new JsonObject();
        next["version"] = "2.0";
        var replacement = AddonPath(next);
        CopyAddon(path, replacement);
        var manifest = Path.Combine(replacement, "manifest.json");
        File.WriteAllText(manifest, File.ReadAllText(manifest).Replace("1.0", "2.0"));
        await ReplaceAddon(key, next);
        if (Directory.Exists(path) || !Addons.Enabled(key, bob) ||
            !(await profile.GetBrowserExtensionsAsync()).Any(e => e.Id == (string)next["ids"]![bob]! && e.IsEnabled))
            throw new Exception("Extension update lost its account");
        approveAddonTest = true;
        await ManageAddons(request);
        if (Directory.Exists(replacement) || Addons.Keys.Any() || (await profile.GetBrowserExtensionsAsync()).Any(e => e.Name == "Air local test"))
            throw new Exception("Incomplete uninstall");
        Log("addon-removal");
    }
}
