using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyManualRetry(Func<string, Task> check, JsonArray columns)
    {
        var first = (string)columns[0]!["id"]!;
        await Until("first column ready", () => Task.FromResult(tiles.TryGetValue(first, out var tile) && tile.Ready));
        const string posts = """
            document.querySelector('main').innerHTML='<div role="tablist"><button role="tab" aria-selected="true">For you</button></div>' +
              ['ja','en'].map((lang,i)=>`<article data-testid="tweet"><a href="/test/status/${i+1}"><time>now</time></a><div data-testid="tweetText" lang="${lang}">${lang} post</div></article>`).join('')
            """;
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
        Log("manual-retry");
    }
}
