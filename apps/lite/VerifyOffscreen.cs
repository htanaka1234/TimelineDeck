namespace TimelineDeck.Lite;

sealed partial class Program
{
    async Task VerifyOffscreen()
    {
        await Load("24");
        var keys = state["decks"]![0]!["columns"]!.AsArray().Select(c => (string)c!["id"]!).ToArray();
        string first = keys[0], last = keys[^1];
        await Until("first tile", () => Task.FromResult(tiles.TryGetValue(first, out var t) && t.Ready && t.Exposed));
        await Task.Delay(1500);
        int opened = tiles.Count;
        if (tiles.ContainsKey(last) || opened == keys.Length || tiles.Values.Any(t => !t.Exposed))
            throw new Exception("Off-screen tile opened before it was shown");
        if (await Shell.ExecuteScriptAsync($"!document.querySelector('#web-{last} .spinner')") != "true")
            throw new Exception("Unopened tile kept a spinner");

        // Only the tiles that scroll into view get a page.
        await Shell.ExecuteScriptAsync($"document.getElementById('web-{last}').scrollIntoView({{inline:'end',behavior:'instant'}})");
        await Until("shown tile", () => Task.FromResult(tiles.TryGetValue(last, out var t) && t.Ready && t.Exposed));
        var shown = tiles[last];

        // Leaving the window again keeps the page and its reading position.
        await Shell.ExecuteScriptAsync($"document.getElementById('web-{first}').scrollIntoView({{inline:'start',behavior:'instant'}})");
        await Until("hidden tile suspended", () => Task.FromResult(!shown.Exposed && shown.Suspended));
        if (tiles.GetValueOrDefault(last) != shown) throw new Exception("Hidden tile lost its page");
        Log("verified", ("offscreenTiles", true), ("opened", opened), ("columns", keys.Length));
    }
}
