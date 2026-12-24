using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    const string GoFullPageId = "fdpohaocaechififmbbbbbknoalclacl";

    // Download the store packages and exercise their real popups in an isolated profile.
    async Task VerifyStoreExtensions(Tile tile)
    {
        if (!AccountTest || !LocalWeb(tile.Browser.Source)) throw new InvalidOperationException();
        var downloads = Directory.CreateDirectory(Path.Combine(folder, "Downloads")).FullName;
        File.WriteAllText(Path.Combine(downloads, "image.png"), "keep");
        await tile.Browser.ExecuteScriptAsync("""
            document.body.innerHTML = '<img src="/photo.svg"><div style="position:absolute;top:3900px;height:100px;width:100%;background:blue"></div>'
            document.body.style.cssText = 'margin:0;height:4000px;background:red'
            """);
        await Until("photo", async () => await tile.Browser.ExecuteScriptAsync("document.images[0].naturalWidth === 128") == "true");

        foreach (var id in new[] { ImageDownloaderId, GoFullPageId })
        {
            var dir = await ExtensionPackage.Fetch("https://chromewebstore.google.com/detail/" + id,
                Path.Combine(folder, "store-" + id), env.BrowserVersionString);
            ExtensionPackage.AddTabHelper(dir, await TabHelper());
            var installed = await tile.Browser.Profile.AddBrowserExtensionAsync(dir);
            var manifest = JsonNode.Parse(Storage.Read(Path.Combine(dir, "manifest.json")))!.AsObject();
            try
            {
                if (installed.Id != id) throw new Exception("Wrong extension ID " + installed.Id);
                var anchor = new JsonObject { ["x"] = 400.0, ["y"] = 40.0, ["width"] = 24.0, ["height"] = 24.0 };
                await ShowExtension(Extensions.WebProfile, new(id, manifest, id), (string)manifest["action"]!["default_popup"]!, tile, anchor);
                var image = id == ImageDownloaderId;
                var button = image ? "document.querySelector('button[title=\"Download\"]')" : "document.getElementById('btn-download')";
                var ready = image ? "[...document.images].some(i => i.src.endsWith('/photo.svg') && i.naturalHeight === 128)" :
                    "location.pathname === '/capture.html' && [...document.images].some(i => /^(blob|filesystem):/.test(i.src) && i.naturalHeight >= 4000)";
                try
                {
                    await Until("extension page " + id, async () => extensionPopup?.View.Controller is { } page &&
                        await page.CoreWebView2.ExecuteScriptAsync($"({ready}) && !!{button}") == "true");
                }
                catch (TimeoutException)
                {
                    var page = extensionPopup?.View.Controller?.CoreWebView2;
                    Log("store-page", ("id", id), ("url", page?.Source ?? ""),
                        ("html", page == null ? "" : await page.ExecuteScriptAsync("document.body.outerHTML.slice(0, 6000)")));
                    throw;
                }
                var view = extensionPopup!.View;
                var browser = view.Controller!.CoreWebView2;
                int Count() => Directory.GetFiles(downloads, "*.png").Count(f => !Path.GetFileName(f).StartsWith('.'));
                var before = Count();
                if (image)
                {
                    // Script clicks must not save anything.
                    await browser.ExecuteScriptAsync(button + ".click()");
                    await Task.Delay(500);
                    if (Count() != before) throw new Exception("Saved without a real click");
                }
                async Task<nint> Move(string element)
                {
                    var point = JsonNode.Parse(await browser.ExecuteScriptAsync(
                        $"(() => {{ const e = {element}; e.scrollIntoView({{block:'center'}}); const r = e.getBoundingClientRect(); return [(r.x + r.width / 2) * devicePixelRatio, (r.y + r.height / 2) * devicePixelRatio] }})()"))!;
                    var at = ((nint)(int)(double)point[1]! << 16) | (nint)(int)(double)point[0]!;
                    SendMessageW(view.InputWindow, 0x200, 0, at);
                    await Task.Delay(300);
                    return at;
                }
                // Hover ends at once because the real pointer is elsewhere. Show the button without it.
                if (image) await browser.ExecuteScriptAsync("""
                    document.head.append(Object.assign(document.createElement('style'), {
                      textContent: '.group .hidden:has(button[title=Download]) { display: flex !important }'
                    }))
                    """);
                var at = await Move(button);
                void Click()
                {
                    SendMessageW(view.InputWindow, 0x201, 1, at);
                    SendMessageW(view.InputWindow, 0x202, 0, at);
                }
                Click();
                await Until("saved file " + id, () => Task.FromResult(Count() == before + 1));

                var custom = Directory.CreateDirectory(Path.Combine(folder, "custom")).FullName;
                await Downloads("choose");
                Click();
                await Until("custom folder " + id, () => Task.FromResult(Directory.GetFiles(custom, "*.png").Any(f => !Path.GetFileName(f).StartsWith('.'))));
                var files = Directory.GetFiles(custom).Length;
                await Downloads("ask");
                foreach (var approve in new[] { false, true })
                {
                    downloadPrompt = null;
                    approveDownload = approve;
                    Click();
                    await Until($"confirmed {approve} {id}", () => Task.FromResult(downloadPrompt != null && !picking &&
                        (!approve || File.Exists(Path.Combine(custom, "approved.txt")))));
                    if (!approve && Directory.GetFiles(custom).Length != files) throw new Exception("Saved after cancel");
                }
                await Downloads("direct");
                await Downloads("reset");
                Directory.Delete(custom, true);
                Log("store-extension", ("id", id), ("version", (string)manifest["version"]!));
            }
            finally
            {
                CloseExtensionPopup();
                await installed.RemoveAsync();
            }
        }
    }
}
