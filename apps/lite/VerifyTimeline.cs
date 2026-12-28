using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    int fixtureMenuChoice;
    string? fixtureMenuResult;

    async Task VerifyHeads(Tile tile)
    {
        var page = tile.Browser;
        await page.ExecuteScriptAsync("""
            document.body.style='margin:0;overflow-anchor:none'
            const root=document.querySelector('main>div')
            window.batch=n=>root.innerHTML=Array.from({length:15},(_,i)=>
              `<article data-testid="tweet" style="height:160px"><a href="/a/status/${100+n-i}"><time>post</time></a>
              <div data-testid="tweetText">Sample post</div></article>`).join('')
            batch(1)
            """);
        await Until("head 101", () => Task.FromResult(tile.Heads?.FirstOrDefault()?["id"]?.ToString()=="101"));
        await page.ExecuteScriptAsync("batch(2)");
        await Until("head 102", () => Task.FromResult(tile.Heads is { Count: >= 2 } heads &&
            heads[0]!["id"]?.ToString()=="102" && heads[1]!["id"]?.ToString()=="101"));
        // Inserting 102 can anchor 101 one row below the top.
        await page.ExecuteScriptAsync("scrollTo({top:0,behavior:'instant'})");
        tile.View.Controller!.MoveFocus(Microsoft.Web.WebView2.Core.CoreWebView2MoveFocusReason.Programmatic);
        foreach (var type in new[] { "mousePressed", "mouseReleased" })
            await page.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",
                $$"""{"type":"{{type}}","button":"left","clickCount":1,"x":100,"y":90}""");
        async Task Older()
        {
            foreach (var type in new[] { "rawKeyDown", "keyUp" })
                await page.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",
                    $$"""{"type":"{{type}}","modifiers":10,"key":"ArrowDown","code":"ArrowDown","windowsVirtualKeyCode":40}""");
        }
        // A detached search can leave the deck inactive. CDP dispatches keys even
        // then, while :focus no longer identifies the editing element.
        var emulateFocus = await page.ExecuteScriptAsync("document.hasFocus()") != "true";
        if (emulateFocus)
            await page.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", """{"enabled":true}""");
        await page.ExecuteScriptAsync("""
            window.editor=document.createElement('textarea')
            editor.style='position:fixed;top:0'
            document.body.append(editor)
            editor.focus()
            window.composing=false
            window.addEventListener('keydown',event=>{if(event.isComposing) composing=true},true)
            """);
        await Until("editor focused at top after search closed", async () =>
            await page.ExecuteScriptAsync("editor.matches(':focus') && scrollY===0") == "true");
        await Older();
        if (await page.ExecuteScriptAsync("editor.matches(':focus') && scrollY===0") != "true")
            throw new Exception("Editor lost focus or scrolled before composition");
        await page.CallDevToolsProtocolMethodAsync("Input.imeSetComposition",
            """{"text":"へんかん","selectionStart":0,"selectionEnd":4}""");
        await Older();
        await page.CallDevToolsProtocolMethodAsync("Input.insertText", """{"text":"変換"}""");
        if (await page.ExecuteScriptAsync("composing && scrollY===0 && editor.value==='変換'") != "true")
            throw new Exception("IME " + await page.ExecuteScriptAsync("[composing,scrollY,editor.value]"));
        await page.ExecuteScriptAsync("editor.remove()");
        if (emulateFocus)
            await page.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", """{"enabled":false}""");
        Log("ime-focus", ("emulated", emulateFocus));
        await Older();
        await Until("older start", async () => await page.ExecuteScriptAsync("scrollY===160") == "true");
        await page.ExecuteScriptAsync("scrollTo(0,0)");
        await Until("back at top", async () => await page.ExecuteScriptAsync("scrollY===0") == "true");
        string[] Saved() => tile.Heads!.Skip(1).Select(h => h!["id"]!.ToString()).ToArray();
        var before = Saved();
        foreach (int n in new[] { 3, 10, 17, 24, 31 })
        {
            await page.ExecuteScriptAsync($"batch({n})");
            await Until($"head {100+n}", () => Task.FromResult(tile.Heads?[0]?["id"]?.ToString() == (100+n).ToString()));
            if (n == 3 && !Saved().SequenceEqual(before))
                throw new Exception($"Short batch displaced {string.Join(',', before)}: {tile.Heads}");
        }
        if (!Saved().SequenceEqual(["124", "117", "110"]))
            throw new Exception("Wrong saved heads " + tile.Heads);
        Log("saved-heads", ("before", string.Join(',', before)), ("after", string.Join(',', Saved())));
        Log("heads-ime");
    }

    async Task VerifyTimeline(Func<string, Task> change, string key, Tile first, Tile second)
    {
        if (!LocalReading) throw new InvalidOperationException();
        var page = first.Browser;
        async Task Expect(string js) => await Until(js, async () => await page.ExecuteScriptAsync(js) == "true");
        async Task Edit(string patch) => await change($"{{type:'edit-column',id:'{key}',patch:{{{patch}}}}}");
        async Task Point(string selector, bool click = false, string button = "left")
        {
            var target = $"document.querySelector('{selector}')";
            await Expect($"!!{target}?.offsetWidth");
            var point = await page.ExecuteScriptAsync($"(r=>[Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)])({target}.getBoundingClientRect())");
            var xy = JsonNode.Parse(point)!;
            foreach (var type in click ? new[] { "mouseMoved", "mousePressed", "mouseReleased" } : new[] { "mouseMoved" })
                await page.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", new JsonObject {
                    ["type"] = type, ["x"] = (int)xy[0]!, ["y"] = (int)xy[1]!,
                    ["button"] = type == "mouseMoved" ? "none" : button, ["clickCount"] = type == "mouseMoved" ? 0 : 1
                }.ToJsonString());
        }
        async Task WaitLookups(string label, Func<bool> done) => await Until(label, () =>
        {
            PollLookups();
            return Task.FromResult(done());
        });

        foreach (var tile in new[] { first, second })
            await tile.Browser.ExecuteScriptAsync("""
                document.querySelector('main>div').innerHTML = `
                  <div role="tablist"><button role="tab" aria-selected="true">For you</button>
                  <button role="tab" aria-selected="false" id="following">Following</button></div>` +
                  ['original','repost','quote','reply'].map((id,i)=>`<div data-testid="cellInnerDiv">
                    <article id="${id}" data-testid="tweet">
                    ${i===1?'<span data-testid="socialContext">Alex reposted</span>':''}
                    <div data-testid="User-Name"><a href="/fixture">@fixture</a></div>
                    <a href="/fixture/status/${i+10}"><time datetime="2024-01-01T00:00:00Z">Jan 1</time></a>
                    ${i===3?'<div data-testid="replyingTo">Replying to @someone</div>':''}
                    <div data-testid="tweetText" lang="ja">${id} A &amp; B</div>
                    ${i>=2?'<div data-testid="quoteTweet"><span data-testid="socialContext">You reposted</span><div data-testid="tweetText">quote text</div></div>':''}
                    </article></div>`).join('')
                document.querySelector('#following').onclick=e=>{
                  e.target.previousElementSibling.ariaSelected='false'
                  e.target.ariaSelected='true'
                }
                window.visiblePosts=()=>[...document.querySelectorAll('article')].filter(e=>e.offsetHeight).map(e=>e.id).join()
                """);
        await Edit("width:330,homeTab:'following',showReposts:false");
        await Expect("innerWidth<=360 && document.querySelector('#following').ariaSelected==='true' && visiblePosts()==='original,quote,reply'");
        if (await second.Browser.ExecuteScriptAsync("document.querySelector('#following').ariaSelected==='false' && visiblePosts()==='original,repost,quote,reply'") != "true")
            throw new Exception("Home settings leaked");
        Log("home-tabs");
        await Edit("filter:{regions:['JP'],languages:[],showRegion:true,quotes:{regions:['JP'],languages:[]},replies:{regions:[],languages:['en']}}");
        await WaitLookups("region", () => Cached(first, "fixture/about")?.ToString() == "JP");
        await Expect("visiblePosts()==='original,quote' && !!document.querySelector('time[data-deck-region]')");
        await Edit("filter:{regions:['JP'],languages:[],showRegion:false,quotes:{regions:['JP'],languages:[]},replies:{regions:[],languages:['ja']}}");
        await Expect("visiblePosts()==='original,quote,reply'");
        await page.ExecuteScriptAsync("document.querySelector('#reply [data-testid=tweetText]').removeAttribute('lang')");
        await Edit("filter:{regions:['JP'],languages:[],showRegion:true,quotes:{regions:['JP'],languages:[]},replies:{regions:[],languages:['ja']}}");
        await Expect("visiblePosts()==='original,quote'");
        await Edit("filter:{regions:['JP'],languages:[],showRegion:true,quotes:{regions:['JP'],languages:[]},replies:{regions:[],languages:['ja','unknown']}}");
        await Expect("visiblePosts()==='original,quote,reply'");
        Log("region");
        await change("{type:'preferences',patch:{prior:true,defaultSnoozedTopics:['sports','ai']}}");
        bool Snoozed() => snooze == null && renewals.TryGetValue(first.Profile, out var plan) &&
            plan.Due > Environment.TickCount64 + 600000;
        await WaitLookups("snooze", Snoozed);
        await Expect("localStorage.changes==='alice/Sports '");
        await page.ExecuteScriptAsync("localStorage.removeItem('Sports')");
        first.Editing = true;
        LookupSignal(first, "snooze-change", "");
        first.Editing = false;
        await WaitLookups("snooze after dialog", () => snooze?.Owner.Profile == first.Profile);
        snooze!.Cancel();
        await WaitLookups("snooze after interruption", Snoozed);
        await Expect("localStorage.changes==='alice/Sports alice/Sports '");
        await change("{type:'preferences',patch:{defaultSnoozedTopics:[]}}");
        await WaitLookups("deselect", () => Topics(first) == null && Topics(second) == null);
        await Expect("localStorage.Sports==='true' && localStorage.changes==='alice/Sports alice/Sports '");
        Log("snooze");

        var saved = state["profiles"]![0]!["searches"]!.ToJsonString();
        await Point("#original .deck-prior", true);
        var prior = await WaitPanel("search");
        await Until("prior query", () => Task.FromResult(prior.tiles.TryGetValue("search", out var search) &&
            search.Ready && search.Exposed && search.Profile == first.Profile &&
            Uri.UnescapeDataString(search.Url.Replace('+',' ')).Contains("q=from:fixture include:nativeretweets until_time:1704067200&") &&
            search.Url.Contains("f=live")));
        if (!first.Exposed || !first.View.Controller!.IsVisible) throw new Exception("Search hid the timeline");
        await prior.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
        await WaitPanelClosed("search");
        await Until("close prior", () => Task.FromResult(first.Exposed && !tiles.ContainsKey("search")));
        if (state["profiles"]![0]!["searches"]!.ToJsonString() != saved) throw new Exception("Saved prior query");
        Log("prior");

        await page.ExecuteScriptAsync("""
            document.querySelector('#original [data-testid=tweetText]').insertAdjacentHTML('beforeend',
              ' <a id="mention" href="/fixture">@fixture</a>')
            document.querySelector('#quote [data-testid=quoteTweet]').insertAdjacentHTML('afterbegin',
              '<div data-testid="User-Name"><a id="quoted" href="/fixture">@fixture</a></div>')
            document.querySelector('#reply [data-testid=replyingTo]').innerHTML=
              'Replying to <a id="replyTo" href="/fixture">@fixture</a>'
            """);
        async Task Leave()
        {
            await page.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", """{"type":"mouseMoved","x":290,"y":440}""");
            await Expect("!document.querySelector('.deck-profile')");
        }
        const string author = "#original [data-testid=User-Name] a";
        await Point(author);
        await Expect("document.querySelector('.deck-profile')?.innerText.includes('Local profile for alice')===true");
        await Leave();
        foreach (var selector in new[] { "#mention", "#quoted", "#replyTo" })
        {
            await Point(selector);
            await Expect("document.querySelector('.deck-profile a')?.pathname==='/fixture' && localStorage.visits==='1'");
            await Leave();
        }
        await Point(author);
        await Expect("!!document.querySelector('.deck-profile [data-action=follow]') && localStorage.visits==='1'");
        async Task Action(string name) => await Point($".deck-profile [data-action={name}]", true);
        await Action("follow");
        await Action("unfollow");
        await Action("cancel");
        await Expect("localStorage.actions==='alice/follow '");
        await Action("unfollow");
        await Action("confirm");
        await Expect("localStorage.actions==='alice/follow alice/unfollow ' && !localStorage.wrong");
        await Expect("!!document.querySelector('.deck-profile [data-action=follow]')");
        await Leave();
        Log("profile-fixture");
        var deny = Guid.NewGuid();
        var allow = Guid.NewGuid();
        await change($"{{type:'save-word',list:'blockedWords',word:{{id:'{deny}',pattern:'^original',ignoreCase:false}}}}");
        await change($"{{type:'save-word',list:'allowedWords',word:{{id:'{allow}',pattern:'^(original|repost)',ignoreCase:false}}}}");
        await page.ExecuteScriptAsync("document.querySelector('#repost').insertAdjacentHTML('beforeend','<span data-testid=adIndicator>Ad</span>')");
        await change("{type:'preferences',patch:{hideAds:true}}");
        var pendingWords = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        wordsSource = pendingWords.Task;
        await Edit($"wordIds:['{deny}']");
        await Until("word engine requested", () => Task.FromResult(first.LoadingWords));
        first.Version++; // A refresh can finish without replacing the current document.
        await Edit($"wordIds:['{deny}','{allow}'],filter:{{regions:['US'],languages:['en'],showRegion:false}}");
        await Until("latest word rules", () => Task.FromResult(first.Config["prefs"]?["allowedWords"] is JsonArray { Count: 1 }));
        if (first.Previous == first.Config.ToJsonString()) throw new Exception("Unsent word config marked delivered");
        pendingWords.SetResult(await File.ReadAllTextAsync(Path.Combine(Assets, "words.js")));
        await Expect("visiblePosts()==='repost'");
        if (!first.WordsReady || first.LoadingWords) throw new Exception("Word engine not ready");
        if (await second.Browser.ExecuteScriptAsync("visiblePosts()==='original,repost,quote,reply'") != "true")
            throw new Exception("Word settings leaked");
        Log("words");
        await change("{type:'preferences',patch:{hideAds:false}}");
        await Edit($"wordIds:['{deny}'],showReposts:true,filter:{{regions:[],languages:[],showRegion:false}}");
        await Expect("visiblePosts()==='repost,quote,reply'");
        if (first.Config["prefs"]!["allowedWords"] is not JsonArray { Count: 0 } ||
            second.Config["prefs"]!["blockedWords"] != null) throw new Exception("Unselected words");
        await page.ExecuteScriptAsync("""
            const text=document.querySelector('#repost [data-testid=tweetText]')
            text.innerHTML='repost <span id="selected">A &amp; B</span>'
            """);
        foreach (var choice in new[] { 1, 3, 2 })
        {
            fixtureMenuChoice = choice;
            fixtureMenuResult = null;
            await page.ExecuteScriptAsync("getSelection().selectAllChildren(document.querySelector('#selected'))");
            await Point("#selected", true, "right");
            if (choice == 2) break;
            var expected = choice switch {
                1 => "A & B", _ => "https://www.google.com/search?q=A+%26+B"
            };
            await Until("menu " + choice, () => Task.FromResult(fixtureMenuResult != null));
            if (fixtureMenuResult != expected) throw new Exception($"Menu {choice}: {fixtureMenuResult}");
        }
        var results = await WaitPanel("search");
        await Until("X search", () => Task.FromResult(results.tiles.TryGetValue("search", out var search) &&
            search.Ready && search.Exposed && search.Url.Contains("q=A+%26+B&") &&
            search.Config["prefs"]!["blockedWords"] == null && search.Config["prefs"]!["allowedWords"] == null));
        var detached = results.tiles["search"];
        await results.Shell.ExecuteScriptAsync("document.querySelector('.detach-search').click()");
        await WaitPanelClosed("search");
        await Until("independent result", () => Task.FromResult(first.Exposed &&
            searches.ContainsKey(detached) && detached.Exposed && detached.View.Controller!.IsVisible));
        await detached.Browser.ExecuteScriptAsync("""
            document.querySelector('main>div').innerHTML=
              '<article data-testid="tweet"><div data-testid="tweetText" lang="ja">original A &amp; B</div></article>'
            """);
        await Until("independent search words", async () => await detached.Browser.ExecuteScriptAsync(
            "document.visibilityState==='visible' && !!document.querySelector('article').offsetHeight") == "true");
        if (first.Config["prefs"]?["blockedWords"] is not JsonArray { Count: 1 })
            throw new Exception("Missing column rule after detach");
        HideAll();
        fixtureMenuChoice = 1;
        fixtureMenuResult = null;
        PostMenu("search", detached, new JsonObject { ["body"] = "Detached" });
        await Until("copy from visible search with hidden deck", () => Task.FromResult(fixtureMenuResult == "Detached"));
        RestoreGroup();
        searches[detached].Destroy();
        await Until("search released", () => Task.FromResult(searches.Count == 0));
        await Until("restored timeline", async () => second.View.Controller!.IsVisible &&
            await second.Browser.ExecuteScriptAsync("document.visibilityState==='visible'") == "true");
        Log("post-menu");
        await VerifyHeads(second);
        await change($"{{type:'profile',id:'{first.Profile}',patch:{{overrides:{{active:{{images:{{blur:true,shrink:false}},filter:{{regions:[],languages:['en'],showRegion:false}}}},paused:{{}}}}}}}}");
        await Expect("visiblePosts()==='repost,quote,reply'");
        await Until("inherited filter", () => Task.FromResult(
            second.Config["display"]?["filter"]?["languages"]?[0]?.ToString() == "en"));
        await Shell.ExecuteScriptAsync($"deck.panel({{mode:'settings',page:2,edit:{state["profiles"]![0]!.ToJsonString()}}})");
        var settings = await WaitPanel("settings");
        await Until("account defaults", async () => await settings.Shell.ExecuteScriptAsync("!!document.querySelector('.remove-account')") == "true");
        await settings.Shell.ExecuteScriptAsync("document.querySelectorAll('.account-sections [role=tab]')[1].click()");
        await Until("account defaults action", async () => await settings.Shell.ExecuteScriptAsync(
            "!!document.querySelector('.apply-account-defaults:enabled')") == "true");
        await settings.Shell.ExecuteScriptAsync("document.querySelector('.apply-account-defaults').click()");
        await Until("applied filter", async () => await settings.Shell.ExecuteScriptAsync("document.querySelector('.apply-account-defaults')?.disabled") == "true");
        await settings.Shell.ExecuteScriptAsync("document.querySelector('.modal-head button:last-child').click()");
        await WaitPanelClosed("settings");
        await Until("settings closed", () => Task.FromResult(first.Exposed &&
            first.Config["display"]?["filter"]?["languages"]?[0]?.ToString() == "en" &&
            (bool?)first.Config["display"]?["images"]?["blur"] == true));
        await Expect("visiblePosts()===''");
        Log("account-defaults");

        // Hold the file read across a cancellation and a real document replacement.
        var source = await wordsSource;
        var held = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        wordsSource = held.Task;
        async Task SetSecond(string ids) => await change($"{{type:'edit-column',id:'{second.Config["key"]}',patch:{{wordIds:[{ids}]}}}}");
        await SetSecond($"'{deny}'");
        await Until("second word request", () => Task.FromResult(second.LoadingWords));
        await SetSecond("");
        await Until("removed pending rule", () => Task.FromResult(!second.NeedsWords && second.Previous == second.Config.ToJsonString()));
        await SetSecond($"'{allow}'");
        await Until("changed pending rule", () => Task.FromResult(second.NeedsWords));
        var navigation = second.Navigation;
        second.Browser.Reload();
        await Until("new document waiting for rules", () => Task.FromResult(
            second.Navigation != navigation && second.Ready && second.LoadingWords));
        held.SetResult(source);
        await Until("new document received latest rules", () => Task.FromResult(
            second.WordsReady && second.Previous == second.Config.ToJsonString()));
        await second.Browser.ExecuteScriptAsync("""
            document.querySelector('main>div').innerHTML = ['original', 'quote'].map(id =>
              `<article id="${id}" data-testid="tweet"><div data-testid="tweetText" lang="ja">${id}</div></article>`).join('')
            """);
        await Until("new document applied allow list", async () => await second.Browser.ExecuteScriptAsync(
            "!!document.querySelector('#original').offsetHeight && !document.querySelector('#quote').offsetHeight") == "true");
        await SetSecond("");
        await Until("removed allow list", async () => await second.Browser.ExecuteScriptAsync(
            "document.querySelector('#original').offsetHeight===0") == "true");
        Log("words-reload");
    }
}
