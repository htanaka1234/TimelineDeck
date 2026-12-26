using Microsoft.Web.WebView2.Core;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    string? StoragePhase => StorageTest ? Environment.GetEnvironmentVariable("LITE_STORAGE_PHASE") : null;

    async Task MeasureStorage()
    {
        var painted = new TaskCompletionSource<double>();
        void Frame(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (e.Source == Home && e.TryGetWebMessageAsString() == "storage-paint")
                painted.TrySetResult(clock.Elapsed.TotalMilliseconds - stages["settings"]);
        }
        Shell.WebMessageReceived += Frame;
        await Shell.ExecuteScriptAsync("""
            requestAnimationFrame(function check(){
              if(document.visibilityState==='visible' && document.querySelector('.col-title')?.textContent==='復元したホーム')
                requestAnimationFrame(()=>chrome.webview.postMessage('storage-paint'))
              else requestAnimationFrame(check)
            })
            """);
        Log("storage-paint", ("ms", await painted.Task.WaitAsync(TimeSpan.FromSeconds(10))));
        Shell.WebMessageReceived -= Frame;
    }

    static readonly Queue<string?> selections = new();
    string? TestPick(string kind)
    {
        var name = selections.Dequeue();
        return name == null ? null : Path.Combine(folder, name);
    }

    async Task VerifyStorage()
    {
        if (args.Contains("--storage-perf")) return;
        if (StartTest)
        {
            await MeasureStart();
            return;
        }
        var current = this;
        async Task Run(string js) => await current.Shell.ExecuteScriptAsync(js);
        Task Check(string js) => Until(js, async () => await current.Shell.ExecuteScriptAsync(js) == "true");
        async Task Open()
        {
            await Run("deck.panel({mode:'settings',page:5})");
            current = await WaitPanel("settings");
            await Check("!!document.querySelector('.settings .path')");
            await Run("[...document.querySelectorAll('button')].find(b=>b.textContent==='保存先と設定の復元').click()");
            current = await WaitPanel("storage");
            await Check("!!document.querySelector('.storage-form')");
        }
        async Task Select(string name)
        {
            selections.Enqueue(name);
            await Run("document.querySelector('.storage-import button').click()");
            await Check($"document.querySelector('.storage-import .path')?.textContent==='{Path.GetFileName(name)}'");
        }
        switch (StoragePhase)
        {
            case "isolated":
                await WaitPanel("login");
                Log("isolated-first-login");
                break;
            case "electron-first":
                await Check("document.querySelector('.col-title')?.textContent==='復元したホーム'");
                await Check("document.querySelectorAll('.col-title')[1]?.textContent==='復元した検索'");
                if (paths.profile != folder || paths.session != folder || PanelWindow("login") != null)
                    throw new Exception("Unexpected login or imported browser paths");
                Log("electron-imported");
                break;
            case "demo":
                await Check("!!document.querySelector('.post')");
                await Run("deck.capabilities.demo.demo({id:'temporary',body:'Local demo only',avatar:'face',handle:'lite',name:'Lite',stats:[0,0,0],minutes:1})");
                await Check("!!document.querySelector('[data-post=temporary]')");
                await Run("document.querySelector('[data-post=temporary] .bm').click()");
                await Check("!!document.querySelector('[data-post=temporary] .bm.active')");
                selections.Enqueue("demo.json");
                await Run("deck.capabilities.storage.exportSettings().then(()=>window.exported=true)");
                await Check("window.exported===true");
                Log("demo-exported");
                break;
            case "restore":
                await Check("!!document.querySelector('.post') && !document.querySelector('[data-post=temporary]')");
                var cookie = Shell.CookieManager.CreateCookie("liteStorage", "original", "x.com", "/");
                cookie.Expires = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds();
                Shell.CookieManager.AddOrUpdateCookie(cookie);
                await Open();
                await Run("window.io=deck.capabilities.storage;window.paths={profile:profile.value,session:session.value}");
                foreach (var invalid in new[] { "invalid.json", "large.json", "bad-state.json" })
                {
                    selections.Enqueue("first.json");
                    selections.Enqueue(invalid);
                    await Run("""
                        window.rejected=null;
                        io.pickSettings().then(async first=>{
                          const next=await io.pickSettings()
                          window.rejected=next==='invalid' && !(await io.applyStorage(paths, first.id))
                        })
                        """);
                    await Check("window.rejected===true");
                }
                await Select("first.json");
                await Run("[...document.querySelectorAll('.storage-import button')].find(b=>b.textContent==='Electron 版から引き継ぐ').click()");
                await Check("document.querySelector('.storage-import .path')?.textContent==='deck.json'");
                if (await current.Shell.ExecuteScriptAsync("profile.value===session.value && profile.value===paths.profile") != "true")
                    throw new Exception("Imported paths leaked");
                selections.Enqueue("画面");
                selections.Enqueue("セッション");
                await Run("document.querySelectorAll('.storage-field')[0].querySelector('button').click()");
                await Check("profile.value.endsWith('画面')");
                await Run("document.querySelectorAll('.storage-field')[1].querySelector('button').click()");
                await Check("session.value.endsWith('セッション')");
                await Run("document.querySelector('.storage-actions .primary').click()");
                await Until("apply restored settings", () => Task.FromResult(restarting));
                break;
            case "inspect":
                if (sessions == env) throw new Exception("Session directory was ignored");
                var view = new TileWindow(Handle);
                try
                {
                    await view.InitializeAsync(sessions);
                    if ((await view.Controller!.CoreWebView2.CookieManager.GetCookiesAsync("https://x.com/")).Count != 0)
                        throw new Exception("Moved the previous session");
                }
                finally { view.Close(); }
                await Check("document.querySelector('.col-title')?.textContent==='復元したホーム'");
                await Check("document.querySelectorAll('.col-title')[1]?.textContent==='復元した検索'");
                await Run("deck.boot().then(b=>window.restored=b)");
                await Check("window.restored?.state.searches[0]==='https://x.com/search?q=lite'");
                await Check("restored.info.storage.profile.endsWith('画面') && restored.info.storage.session.endsWith('セッション')");
                await Check("Array.isArray(restored.info.browsers) && restored.info.browsers.every(b=>b.id && b.name && b.path)");
                await Run("deck.panel({mode:'settings',page:5})");
                current = await WaitPanel("settings");
                await Check("!!document.querySelector('.settings .path')");
                selections.Enqueue(null);
                selections.Enqueue("export.json");
                await Run("window.save=()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='設定をバックアップ保存').click();save()");
                await Until("cancel export", () => Task.FromResult(selections.Count == 1 && !picking));
                if (File.Exists(Path.Combine(folder, "export.json"))) throw new Exception("Exported after cancel");
                await Run("save()");
                await Until("export", () => Task.FromResult(File.Exists(Path.Combine(folder, "export.json"))));
                Log("storage-verified");
                break;
            case "legacy":
                await Open();
                await Select("legacy.json");
                await Run("document.querySelector('.storage-actions .primary').click()");
                await Until("restore legacy", () => Task.FromResult(restarting));
                break;
            case "migrated":
                await Run("deck.boot().then(b=>window.migrated=b.state)");
                await Check("""
                    window.migrated?.profiles.length===2 && !migrated.searches.length &&
                    migrated.profiles.every(p=>p.searches.length===1 && p.searches[0]==='https://x.com/search?q=lite')
                    """);
                Log("migrated", ("browser", Shell.BrowserProcessId));
                break;
            case "original":
                if (!(await Shell.CookieManager.GetCookiesAsync("https://x.com/")).Any(c =>
                    c.Name == "liteStorage" && c.Value == "original")) throw new Exception("Original session missing");
                Log("session-preserved");
                break;
            case "broken":
                if (warning == null) throw new Exception("Missing backup warning");
                await Check($"document.body.innerText.includes('{warning}') && !!document.querySelector('.post')");
                Log("recovered", ("backup", warning));
                break;
            default: throw new ArgumentException("Unknown storage phase");
        }
    }
}
