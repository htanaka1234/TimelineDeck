using Microsoft.Web.WebView2.Core;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    // No host_permissions or content scripts in the test extensions.
    // Both the popup and the worker must identify the selected tile independently.
    const string ProbeWorker = """
        chrome.runtime.onMessage.addListener((request, sender, reply) => {
          if (request !== 'active') return
          ;(async () => {
            const [tab] = await chrome.tabs.query({active:true, lastFocusedWindow:true})
            return {id:tab?.id ?? null}
          })().then(reply, error => reply({error:String(error)}))
          return true
        })
        """;

    const string ProbePopup = """
        const result = {page:location.pathname}
        function finish() {
          document.title = 'probe:' + JSON.stringify(result)
        }
        async function run() {
          const worker = Promise.resolve().then(() => chrome.runtime.sendMessage('active'))
            .then(data => result.worker=data, error => result.worker={error:String(error)})
          let tab
          try {
            ;[tab] = await chrome.tabs.query({active:true, currentWindow:true})
            result.id = tab?.id ?? null
            if (tab?.url?.startsWith('http://127.0.0.1:')) result.url = tab.url
          } catch (error) { result.queryError = String(error) }
          if (Number.isInteger(tab?.id)) {
            try {
              if (tab.url?.endsWith('/red')) await chrome.action.setPopup({tabId:tab.id, popup:'red.html'})
              const popup = await chrome.action.getPopup({tabId:tab.id})
              result.popup = new URL(popup, location.href).pathname
            } catch (error) { result.popupError = String(error) }
          }
          try {
            const [{result:text}] = await chrome.scripting.executeScript({target:{tabId:tab?.id}, func:(id)=>document.querySelector(id).textContent, args:['body']})
            result.text = text
          } catch (error) { result.scriptError = String(error) }
          try {
            const png = await chrome.tabs.captureVisibleTab(tab?.windowId, {format:'png'})
            result.captured = !!png
            const image = new Image()
            image.src = png
            await image.decode()
            const ctx = document.createElement('canvas').getContext('2d')
            ctx.drawImage(image, Math.floor(image.width/2), Math.floor(image.height/2), 1, 1, 0, 0, 1, 1)
            result.rgb = [...ctx.getImageData(0,0,1,1).data].slice(0,3).join(',')
          } catch (error) { result.captureError = String(error) }
          await Promise.race([worker, new Promise(resolve=>setTimeout(resolve,2500))])
        }
        run().catch(error => result.error=String(error)).finally(finish)
        """;

    async Task VerifyExtensions(Tile red, Tile blue)
    {
        var profile = red.Browser.Profile;
        if (!AccountTest || red == blue || profile.ProfileName != blue.Browser.Profile.ProfileName ||
            new[] { red, blue }.Any(t => !t.Exposed || t.View.Controller?.IsVisible != true ||
                new Uri(t.Browser.Source) is not { Scheme: "http", Host: "127.0.0.1" }))
            throw new InvalidOperationException("Expected two visible local Web tiles in one isolated profile");

        var evidence = new JsonObject();
        await VerifyAddonToolbar(red);
        foreach (bool active in new[] { true, false })
        {
            var name = active ? "activeTab" : "unprivileged";
            var dir = Directory.CreateDirectory(Path.Combine(folder, "extension-" + Guid.NewGuid())).FullName;
            File.WriteAllText(Path.Combine(dir, "manifest.json"), $$$"""
                {"manifest_version":3,"name":"Local {{{name}}} probe","version":"1.0",
                 "permissions":{{{(active ? "[\"activeTab\",\"scripting\"]" : "[]")}}},
                 "action":{"default_popup":"popup.html"},"background":{"service_worker":"worker.js"}}
                """);
            File.WriteAllText(Path.Combine(dir, "worker.js"), ProbeWorker);
            File.WriteAllText(Path.Combine(dir, "options.html"), "<!doctype html><title>Extension options</title>");
            File.WriteAllText(Path.Combine(dir, "popup.js"), ProbePopup);
            foreach (var file in new[] { "popup.html", "red.html" })
                File.WriteAllText(Path.Combine(dir, file), "<!doctype html><title>Loading</title><script src='popup.js'></script>");
            var samples = new JsonObject();
            evidence[name] = samples;
            CoreWebView2BrowserExtension? extension = null;
            try
            {
                ExtensionPackage.AddTabHelper(dir, await TabHelper());
                extension = await profile.AddBrowserExtensionAsync(dir);
                var source = new ExtensionSource(extension.Id,
                    JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "manifest.json")))!.AsObject());
                var settings = new Extensions(folder);
                var key = extension.Id;
                async Task SetWeb(bool enabled)
                {
                    settings.SetEnabled(key, Extensions.WebProfile, enabled);
                    await extension.EnableAsync(settings.Enabled(key, Extensions.WebProfile));
                    var installed = (await profile.GetBrowserExtensionsAsync()).Single(item => item.Id == key);
                    if (installed.IsEnabled != enabled) throw new Exception("Extension enable state mismatch");
                }
                await SetWeb(false);
                await SetWeb(true);
                if (await settings.Remove(key, false, async () => await extension.RemoveAsync()) ||
                    !new Extensions(folder).Enabled(key, Extensions.WebProfile) ||
                    !(await profile.GetBrowserExtensionsAsync()).Any(item => item.Id == key && item.IsEnabled))
                    throw new Exception("Cancelled uninstall changed the extension");
                samples["enabled"] = true;
                samples["cancelled"] = true;
                if (active) await VerifyPopup(blue, source);
                samples["red"] = await ProbeAction(red, source);
                if (!active) continue;
                samples["blue"] = await ProbeAction(blue, source);
                samples["again"] = await ProbeAction(red, source);
            }
            catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or NotSupportedException)
            {
                samples["error"] = ex.Message;
            }
            finally
            {
                if (extension != null) await extension.RemoveAsync();
            }
        }

        var enabled = evidence["activeTab"]!;
        static bool Matches(JsonNode? sample, string expected, string text, string color, string popup, string page) =>
            (string?)sample?["text"] == text && (string?)sample["page"] == page &&
            sample["id"] != null && JsonNode.DeepEquals(sample["id"], sample["worker"]?["id"]) &&
            (string?)sample["url"] == expected && (string?)sample["rgb"] == color && (string?)sample["popup"] == popup;
        var denied = evidence["unprivileged"]?["red"];
        bool compatible = Matches(enabled["red"], red.Browser.Source, "RED", "255,0,0", "/red.html", "/popup.html") &&
            Matches(enabled["blue"], blue.Browser.Source, "BLUE", "0,0,255", "/popup.html", "/popup.html") &&
            Matches(enabled["again"], red.Browser.Source, "RED", "255,0,0", "/red.html", "/red.html") &&
            !JsonNode.DeepEquals(enabled["red"]?["id"], enabled["blue"]?["id"]) &&
            denied?["scriptError"] != null && denied["captureError"] != null && denied["captured"] == null;
        if (denied?["captured"]?.GetValue<bool>() == true)
            throw new Exception("Unprivileged extension captured a tab");
        Log("extensions", ("compatible", compatible), ("evidence", evidence.ToJsonString()));
    }

    async Task<JsonObject> ProbeAction(Tile target, ExtensionSource extension)
    {
        // Do not mistake Chromium's capture quota for a permission denial.
        await Task.Delay(1100);
        var anchor = new JsonObject { ["x"] = 400.0, ["y"] = 40.0, ["width"] = 24.0, ["height"] = 24.0 };
        try
        {
            await ShowExtension(target.Profile == "" ? Extensions.WebProfile : target.Profile, extension, "popup.html", target, anchor);
            var popup = extensionPopup?.View.Controller!.CoreWebView2 ?? throw new Exception("Extension window did not open");
            await Until("popup result", () => Task.FromResult(popup.DocumentTitle.StartsWith("probe:", StringComparison.Ordinal)));
            return JsonNode.Parse(popup.DocumentTitle[6..])!.AsObject();
        }
        catch (Exception ex) when (ex is TimeoutException or InvalidOperationException or System.Text.Json.JsonException)
        {
            return new JsonObject { ["error"] = ex.Message };
        }
        finally { CloseExtensionPopup(); }
    }
}
