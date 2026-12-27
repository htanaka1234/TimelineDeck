using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifySharedTimeline(Func<string, Task> change, Func<string, Task> check, JsonArray columns)
    {
        var first = (string)columns[0]!["id"]!;
        var second = (string)columns[1]!["id"]!;
        var profile = (string)columns[0]!["profile"]!;
        await change($"{{type:'edit-column',id:'{second}',patch:{{profile:'{profile}',filter:{{languages:['ja'],regions:[],showRegion:false}}}}}}");
        failNextFixturePage = true;
        await change("{type:'preferences',patch:{sharedTimeline:true}}");
        await check("document.querySelectorAll('.shared-timeline').length===2");
        await Until("one shared source", () => Task.FromResult(tiles.Count == 1 &&
            tiles.Values.Single() is { Ready: true, Timeline.Members.Count: 2 }));
        var reader = tiles.Values.Single();
        await check(@"/\b503\b/.test(document.querySelector('.shared-timeline [role=alert]')?.innerText)");
        await Shell.ExecuteScriptAsync("document.querySelector('.shared-timeline [role=alert] button').click()");
        await Until("retry failed shared source", () => Task.FromResult(reader.Ready && !reader.Failed));
        await check("!document.querySelector('.shared-timeline [role=alert]')");
        const string posts = """
            document.querySelector('main').innerHTML='<div role="tablist"><button role="tab" aria-selected="true">For you</button></div>' +
              ['ja','en'].map((lang,i)=>`<article data-testid="tweet"><a href="/test/status/${i+1}"><time>now</time></a><div data-testid="tweetText" lang="${lang}">${lang} post</div></article>`).join('')
            """;
        await reader.Browser.ExecuteScriptAsync(posts);
        string Feed(string key) => $"document.querySelector('#feed-{key}')";
        await check($"{Feed(first)}.querySelectorAll('article').length===2 && {Feed(second)}.querySelectorAll('article').length===1 && {Feed(second)}.textContent.includes('ja post')");
        Log("verified", ("sharedFirstRetry", true));
        var previous = reader.Navigation;
        var reload = $"deck.command({LiteJson.Encode((string)reader.Config["key"]!)},'reload')";
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var events = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        bool connected = false;
        reader.Browser.WebResourceRequested += async (_, request) =>
        {
            var path = new Uri(request.Request.Uri).AbsolutePath;
            if (path is not ("/slow" or "/live_pipeline/events")) return;
            var deferral = request.GetDeferral();
            if (path == "/live_pipeline/events") connected = true;
            await (path == "/slow" ? release : events).Task;
            deferral.Complete();
        };
        await reader.Browser.ExecuteScriptAsync("void fetch('/live_pipeline/events?test=1'); void fetch('/slow')");
        await Until("pending fetch", () => Task.FromResult(connected && reader.Timeline!.Monitor!.Busy));
        await Shell.ExecuteScriptAsync(reload);
        await Task.Delay(300);
        release.SetResult();
        await Until("fetch finished with event stream open", () => Task.FromResult(!reader.Timeline!.Monitor!.Busy));
        if (reader.Navigation != previous || reader.Refreshing) throw new Exception("Reload interrupted a pending fetch");
        await Shell.ExecuteScriptAsync(reload);
        await Until("shared reload", () => Task.FromResult(reader.Navigation != previous && reader.Ready));
        events.SetResult();
        await check($"{Feed(first)}.textContent.includes('en post')");
        await reader.Browser.ExecuteScriptAsync(posts.Replace(" post", " updated"));
        await check($"{Feed(second)}.textContent.includes('ja updated')");
        await Shell.ExecuteScriptAsync($"{Feed(first)}.querySelector('.open-original').click()");
        await Until("independent original", () => Task.FromResult(tiles.Count == 2 && tiles.ContainsValue(reader) &&
            tiles.TryGetValue(first, out var original) && original.Ready && original.Timeline == null));
        await check($"document.querySelectorAll('.shared-timeline').length===1 && {Feed(second)}.textContent.includes('ja updated')");
        await change("{type:'preferences',patch:{sharedTimeline:false}}");
        await Until("reader released", () => Task.FromResult(tiles.Count == 2 && tiles.Values.All(t => t.Ready && t.Timeline == null)));
        var front = tiles[first];
        await front.Browser.ExecuteScriptAsync(posts);
        await Shell.ExecuteScriptAsync("""
            (() => {
              const input = document.querySelector('.searchbox input')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'test')
              input.dispatchEvent(new Event('input', {bubbles:true}))
              document.querySelector('.quick-submit').click()
            })()
            """);
        await Until("open quick search", () => Task.FromResult(tiles.TryGetValue("quick", out var quick) &&
            quick.Ready && (bool?)front.Config["busy"] == true && front.Exposed));
        if (Available(front)) throw new Exception("Automatic refresh during search");
        failNextFixturePage = true;
        await Shell.ExecuteScriptAsync($"deck.command('{first}','reload')");
        await check(@"/\b503\b/.test(document.querySelector('.reload-failure')?.innerText)");
        if (tiles[first] != front || await front.Browser.ExecuteScriptAsync("document.querySelector('article')?.textContent.includes('ja post')") != "true")
            throw new Exception("Manual reload lost the original posts");
        await Shell.ExecuteScriptAsync("document.querySelector('.reload-failure button').click()");
        await Until("manual retry", () => Task.FromResult(front.Next is { Manual: true, Ready: true, Loaded: true }));
        await front.Next!.Browser.ExecuteScriptAsync(posts.Replace(" post", " restored"));
        await Until("manual handoff", () => Task.FromResult(tiles[first] != front));
        await check("!document.querySelector('.reload-failure')");
        await check("!!document.querySelector('.quick-results')");
        Log("verified", ("manualRetryRetained", true), ("manualDuringSearch", true));
        Log("shared-timeline");
    }
}
