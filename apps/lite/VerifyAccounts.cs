using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task MeasureAccount(Tile tile)
    {
        var browser = tile.Browser;
        var samples = new double[50];
        for (int i = 0; i < samples.Length; i++)
        {
            var loaded = new TaskCompletionSource<bool>();
            void Complete(Microsoft.Web.WebView2.Core.CoreWebView2 sender,
                Microsoft.Web.WebView2.Core.CoreWebView2NavigationCompletedEventArgs e) => loaded.TrySetResult(e.IsSuccess);
            browser.NavigationCompleted += Complete;
            browser.Reload();
            if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(15))) throw new Exception("Reload failed");
            browser.NavigationCompleted -= Complete;
            await Until("authenticated paint", async () =>
            {
                var result = await browser.ExecuteScriptAsync(
                    "document.visibilityState==='visible' && document.body.dataset.account==='bob' && performance.getEntriesByName('first-contentful-paint')[0]?.startTime");
                return double.TryParse(result, System.Globalization.CultureInfo.InvariantCulture, out samples[i]) && samples[i] > 0;
            });
        }
        Log("authenticated-paint", ("samples", samples), ("p95", samples.Order().ElementAt(47)));
    }

    async Task VerifyAccounts()
    {
        Task Check(string js) => Until(js, async () => await Shell.ExecuteScriptAsync(js) == "true");
        JsonArray Accounts() => state["profiles"]!.AsArray();
        JsonArray Columns() => state["decks"]![0]!["columns"]!.AsArray();
        string Owner(string handle) => (string)Accounts().Single(p => (string?)p!["handle"] == handle)!["id"]!;

        async Task Change(string change)
        {
            await Shell.ExecuteScriptAsync($"window.changed=null;deck.change('{deck}',{change}).then(ok=>window.changed=ok)");
            await Check("window.changed!==null");
            if (await Shell.ExecuteScriptAsync("window.changed") != "true") throw new Exception(change);
        }

        async Task Register(string handle)
        {
            Program? settings = null;
            if (handle != "alice" || !args.Contains("--first-login"))
            {
                await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:2})");
                settings = await WaitPanel("settings");
                await Until("add account", async () => await settings.Shell.ExecuteScriptAsync(
                    "!!document.querySelector('.settings-body button.secondary.wide')") == "true");
                await settings.Shell.ExecuteScriptAsync("document.querySelector('.settings-body button.secondary.wide').click()");
            }
            var auth = await WaitPanel("login");
            Task CheckLogin(string js) => Until(js, async () => await auth.Shell.ExecuteScriptAsync(js) == "true");
            await CheckLogin("!!document.querySelector('[data-auth=app]')");
            await auth.Shell.ExecuteScriptAsync("document.querySelector('dialog footer button').click()");
            await CheckLogin("document.querySelector('#web-login')?.clientWidth === Math.min(innerWidth, 660)");
            await Until("usable login viewport", async () => auth.tiles.TryGetValue("login", out var view) &&
                view.Exposed && view.View.Controller!.IsVisible &&
                await view.Browser.ExecuteScriptAsync("innerWidth >= 400 && innerHeight >= 400") == "true");
            await auth.Shell.ExecuteScriptAsync("document.querySelector('dialog footer button').click()");
            await CheckLogin("!!document.querySelector('[data-auth=app]')");
            if (handle == "bob")
            {
                var login = auth.tiles["login"];
                var foreign = login.Config.DeepClone();
                foreign["profile"] = Owner("alice");
                auth.Sync(new JsonObject { ["deck"] = deck, ["mounts"] = new JsonArray(foreign) });
                if (auth.tiles.GetValueOrDefault("login") != login || login.Profile == Owner("alice"))
                    throw new Exception("Foreign login layout accepted");
            }
            await CheckLogin("Array.from(document.querySelectorAll('[data-auth]'),b=>b.dataset.auth).sort().join()==='app,sms'");
            await auth.Shell.ExecuteScriptAsync("document.querySelector('[data-auth=app]').click()");
            await CheckLogin($"document.querySelector('.account-setup .success')?.textContent.includes('@{handle}')");
            if (handle == "alice")
                await auth.Shell.ExecuteScriptAsync("document.querySelector('.account-setup button.primary').click()");
            else
            {
                await auth.Shell.ExecuteScriptAsync("[...document.querySelectorAll('.account-setup button')].find(b=>b.textContent.includes('デッキを作成')).click()");
                settings = await WaitPanel("settings");
                await Until("create Bob's deck", async () => await settings.Shell.ExecuteScriptAsync(
                    "document.querySelector('.deck-create')?.textContent.includes('bob')") == "true");
            }
            await WaitPanelClosed("login");
            if (settings != null)
            {
                await settings.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
                await WaitPanelClosed("settings");
            }
            var column = ReadDeck("demo").State["decks"]![0]!["columns"]![0]!;
            column["profile"] = Owner(handle);
            column["refreshSeconds"] = 0;
            column["id"] = Guid.NewGuid().ToString();
            await Change($"{{type:'add-column',column:{column.ToJsonString()}}}");
            await Session(handle);
            Log("registered", ("handle", handle));
        }

        async Task Session(string handle, int index = 0)
        {
            var id = Owner(handle);
            var key = (string)state["decks"]![index]!["columns"]!.AsArray().Single(c => (string?)c!["profile"] == id)!["id"]!;
            await Until("session " + handle, async () => tiles.TryGetValue(key, out var tile) && tile.Ready &&
                tile.Exposed && tile.View.Controller!.IsVisible &&
                await tile.Browser.ExecuteScriptAsync($"document.body.dataset.account==='{handle}'") == "true");
        }

        async Task CheckAvatars()
        {
            const string alice = "document.querySelector('img.badge[title=\"@alice\"]')";
            const string bob = "document.querySelector('img.badge[title=\"@bob\"]')";
            await Check($"{alice}?.naturalWidth===32 && {bob}?.naturalWidth===32 && {alice}.src!=={bob}.src");
            var blue = await Shell.ExecuteScriptAsync($"{bob}.src");
            await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:3})");
            var settings = await WaitPanel("settings");
            await Until("avatar on settings open", async () => await settings.Shell.ExecuteScriptAsync(
                $"{alice}?.naturalWidth===32 && {alice}.src!=={blue}") == "true");
            var tile = tiles.Values.Single(t => t.Profile == Owner("alice"));
            await tile.Browser.ExecuteScriptAsync("document.querySelector('[data-testid=SideNav_AccountSwitcher_Button] img').src='https://pbs.twimg.com/profile_images/updated'");
            await Check($"{alice}?.src==={blue} && {bob}.src==={blue}");
            await Until("updated settings avatar", async () => await settings.Shell.ExecuteScriptAsync($"{alice}?.src==={blue}") == "true");
            await settings.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
            await WaitPanelClosed("settings");
            Log("avatars");
        }

        async Task CheckBrowserPicker()
        {
            const string name = "Test Browser.exe";
            var file = Path.Combine(folder, name);
            File.WriteAllText(file, "fixture");
            await Shell.ExecuteScriptAsync("deck.panel({mode:'settings',page:11})");
            var settings = await WaitPanel("settings");
            const string browse = "document.querySelector('.browser-choice button')";
            await Until("browser picker", async () => await settings.Shell.ExecuteScriptAsync("!!" + browse) == "true");
            selections.Enqueue("accounts.json");
            await settings.Shell.ExecuteScriptAsync(browse + ".click()");
            await Until("reject non-executable", async () => await settings.Shell.ExecuteScriptAsync(
                "!!document.querySelector('.browser-choice [role=alert]')") == "true");
            selections.Enqueue(name);
            await settings.Shell.ExecuteScriptAsync(browse + ".click()");
            await Until("selected browser", async () => (string?)state["prefs"]?["edge"] is { Length: > 0 } id &&
                await settings.Shell.ExecuteScriptAsync($$"""
                    (() => {
                      const select = document.querySelector('.browser-choice select')
                      return select?.value === {{LiteJson.Encode(id)}} && select.title === {{LiteJson.Encode(file)}}
                    })()
                    """) == "true");
            settings.ClosePanel();
            await WaitPanelClosed("settings");
            Log("browser-picker");
        }

        async Task CheckDecks()
        {
            var alice = Owner("alice");
            var bob = Owner("bob");
            var first = deck;
            var second = Guid.NewGuid().ToString();
            await Change($"{{type:'create-deck',id:'{second}',title:'Other',primary:'{alice}'}}");
            await Shell.ExecuteScriptAsync($"deck.navigate('{second}')");
            await Until("second deck", () => Task.FromResult(deck == second));
            await Change($"{{type:'primary',id:'{bob}'}}");
            if ((string?)state["decks"]![0]!["primary"] != alice || (string?)state["decks"]![1]!["primary"] != bob)
                throw new Exception("Primary accounts not independent");
            var copy = Columns().Single(c => (string?)c!["profile"] == alice)!.DeepClone();
            copy["id"] = Guid.NewGuid().ToString();
            await Change($"{{type:'add-column',column:{copy.ToJsonString()}}}");
            await Session("alice", 1);
            await Shell.ExecuteScriptAsync($"deck.navigate('{first}')");
            await Until("first deck", () => Task.FromResult(deck == first));
            await Session("bob");
            await Change("{type:'preferences',patch:{edge:'Default'}}");
            await Change($"{{type:'profile',id:'{alice}',patch:{{edge:''}}}}");
            if (Links.BrowserFor(state, alice) != "" || Links.BrowserFor(state, bob) != "Default")
                throw new Exception("Browser override was not preserved");
            await Shell.ExecuteScriptAsync($$"""
                window.saved=false;
                Promise.all(['one','two'].map(q=>deck.change('{{deck}}',
                    {type:'saved-search',profile:'{{alice}}',url:'https://x.com/search?q='+q})))
                    .then(ok=>window.saved=ok.every(Boolean))
                """);
            await Check("window.saved");
            if (Accounts()[0]!["searches"]!.AsArray().Count != 2 || Accounts()[1]!["searches"]!.AsArray().Count != 0)
                throw new Exception("Saved searches not isolated");
            await Shell.ExecuteScriptAsync($"deck.panel({{mode:'search',profile:'{bob}',url:'https://x.com/search?q=test'}})");
            var results = await WaitPanel("search");
            await Until("search", async () => results.tiles.TryGetValue("search", out var search) && search.Ready && search.Exposed &&
                await search.Browser.ExecuteScriptAsync("document.body.dataset.account==='bob'") == "true");
            var stale = results.tiles["search"].Config.DeepClone();
            await results.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
            await WaitPanelClosed("search");
            Sync(new JsonObject { ["deck"] = deck, ["mounts"] = new JsonArray(stale) });
            if (tiles.ContainsKey("search")) throw new Exception("Closed search reopened");
            Log("deck-isolation");
        }

        switch (Accounts().Count)
        {
            case 0:
                if (args.Contains("--web") || args.Contains("--web-perf") || args.Contains("--web-add") ||
                    args.Contains("--web-store"))
                {
                    await VerifyWeb(Change);
                    break;
                }
                await Register("alice");
                await Register("bob");
                if (args.Contains("--addons"))
                {
                    await VerifyAddonSettings(Owner("alice"), Owner("bob"));
                    break;
                }
                if (args.Contains("--shared"))
                {
                    await VerifySharedTimeline(Change, Check, Columns());
                    break;
                }
                if (args.Contains("--first-login")) await CheckAvatars();
                if (args.Contains("--verify-snap"))
                {
                    await VerifySnap(Change);
                    break;
                }
                if (args.Contains("--verify-browsers"))
                {
                    if (!ushort.TryParse(Environment.GetEnvironmentVariable("LITE_BROWSER_PORT"), out var port) || port == 0)
                        throw new ArgumentException("Missing loopback port");
                    await Change("{type:'preferences',patch:{edge:'edge'}}");
                    await Change($"{{type:'profile',id:'{Owner("alice")}',patch:{{edge:''}}}}");
                    var url = $"http://127.0.0.1:{port}/{Environment.GetEnvironmentVariable("LITE_ACCOUNT_RUN")}";
                    foreach (var handle in new[] { "alice", "bob" })
                        if (!browsers!.Open(state, url + "#" + handle, Owner(handle)))
                            throw new Exception("Browser launch failed for " + handle);
                    Log("browser-links");
                    break;
                }
                if (args.Contains("--media") || args.Contains("--media-perf"))
                {
                    if (args.Contains("--media")) await VerifyMedia(Change, Owner("alice"));
                    else await MeasureMedia(Change, Owner("alice"));
                    Log("media-verified");
                    break;
                }
                if (args.Contains("--windows"))
                {
                    await CheckBrowserPicker();
                    await Change("{type:'preferences',patch:{language:'system',theme:'system'}}");
                    var lang = SystemEnglish ? "en" : "ja";
                    var theme = SystemDark ? "dark" : "light";
                    await Check($"document.documentElement.lang==='{lang}' && document.documentElement.dataset.theme==='{theme}'");
                    var opposite = theme == "dark" ? "light" : "dark";
                    Emit("signal", new Signal("", "theme", opposite));
                    await Check($"document.documentElement.dataset.theme==='{opposite}'");
                    SendMessageW(Handle, 0x001A, 0, 0);
                    await Check($"document.documentElement.dataset.theme==='{theme}'");
                    await Change("{type:'preferences',patch:{language:'en',theme:'light'}}");
                    Emit("signal", new Signal("", "theme", "dark"));
                    await Check("document.documentElement.lang==='en' && document.documentElement.dataset.theme==='light'");
                    await Change("{type:'preferences',patch:{language:'ja',theme:'dark'}}");
                    await Check("document.documentElement.lang==='ja' && document.documentElement.dataset.theme==='dark'");
                    await Change($"{{type:'primary',id:'{Owner("bob")}'}}");
                    await VerifyWindows(Owner("alice"), Change);
                    break;
                }
                await CheckDecks();
                await Session("alice");
                if (args.Contains("--reading")) await VerifyReading(Change, Check, Columns(), Owner("alice"), Owner("bob"));
                if ((string?)state["primary"] != Owner("alice") || (string?)state["decks"]![0]!["primary"] != Owner("alice"))
                    throw new Exception("Changed primary");
                break;
            case 2:
                if (args.Contains("--windows"))
                {
                    await VerifyRestoredWindows(Change);
                    break;
                }
                await Session("alice");
                await Session("bob");
                Log("restored", ("accounts", "alice,bob"));
                if (args.Contains("--first-login")) await CheckAvatars();
                var id = Owner("alice");
                if (args.Contains("--addons")) await CheckAddonProfiles(id, Owner("bob"));
                await Change($"{{type:'remove-profile',id:'{id}'}}");
                if (args.Contains("--addons"))
                {
                    await VerifyAddonRemoval(id, Owner("bob"));
                    await Session("bob");
                    break;
                }
                if (!retired.Contains(id) || cleanup.Contains(id) || Registered(id) || Columns().Count != 1 ||
                    state["decks"]![1]!["columns"]!.AsArray().Count != 0 ||
                    tiles.Values.Any(t => t.Profile == id)) throw new Exception("Incomplete deletion");
                await Session("bob");
                Log("deleted", ("handle", "alice"));
                break;
            case 1:
                await Session("bob");
                if (retired.Count != 1 || cleanup.Count != 0) throw new Exception("Missing deletion record");
                var view = new TileWindow(Handle);
                try
                {
                    await view.InitializeAsync(env, retired.Single());
                    var browser = view.Controller!.CoreWebView2;
                    ServeAccountFixture(browser);
                    browser.Navigate("https://x.com/home");
                    await Until("deleted cookie", async () =>
                        await browser.ExecuteScriptAsync("document.body?.dataset.account==='anonymous'") == "true");
                }
                catch (System.Runtime.InteropServices.COMException ex) when (ex.HResult == unchecked((int)0x8007012F))
                {
                    // WebView2 can keep the cleared profile marked for deletion across process restarts.
                    Log("deletion-pending");
                }
                finally { view.Close(); }
                Log("verified", ("remaining", "bob"));

                if (args.Contains("--filter-perf"))
                {
                    var tile = tiles.Values.Single();
                    await Change($"{{type:'edit-column',id:'{Columns()[0]!["id"]}',patch:{{refreshSeconds:0,filter:{{regions:[],languages:['ja'],showRegion:false}}}}}}");
                    filterFixture = true;
                    tile.Browser.Reload();
                    await Until("filter fixture", async () => await tile.Browser.ExecuteScriptAsync("window.runFilter?.()") == "true");
                    await Until("filtered paint", async () => await tile.Browser.ExecuteScriptAsync("!!window.filterResult") == "true");
                    Console.WriteLine(await tile.Browser.ExecuteScriptAsync("({type:'filter',target:'lite',...window.filterResult})"));
                }
                if (args.Contains("--transfer-perf")) await VerifyTransfer(Owner("bob"));
                if (args.Contains("--account-perf")) await MeasureAccount(tiles.Values.Single());
                break;
            default: throw new Exception("Unexpected account count");
        }
    }
}
