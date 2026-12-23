using Microsoft.UI.Windowing;
using Windows.Foundation;
using Windows.Graphics;

namespace TimelineDeck.Lite;

sealed partial class Program
{
    readonly Dictionary<Tile, AppWindow> searches = new();

    void DetachSearch(string? profile, string? url)
    {
        var owner = DeckHosts.FirstOrDefault(h => h.deck == deck);
        if (owner == null || !tiles.TryGetValue("search", out var tile) || !tile.Exposed || !tile.Ready ||
            tile.Profile != profile || tile.Url != url || !panels.Matches(tile.Config, state)) return;
        tiles.Remove("search");
        panels.Reset();
        tile.Owner = owner;
        owner.ShowSearch(tile);
        Caption("close-window");
    }

    void ShowSearch(Tile tile)
    {
        var frame = OverlappedPresenter.Create();
        var result = AppWindow.Create(frame);
        result.Title = (bool)tile.Config["en"]! ? "Search · TimelineDeck Air" : "検索 · TimelineDeck Air";
        result.ResizeClient(new SizeInt32(680, 720));
        var parent = Microsoft.UI.Win32Interop.GetWindowFromWindowId(result.Id);
        tile.View.MoveTo(parent);
        searches.Add(tile, result);
        tile.Covered = false;
        void Resize()
        {
            if (!searches.ContainsKey(tile)) return;
            var size = result.ClientSize;
            tile.Exposed = result.IsVisible && frame.State != OverlappedPresenterState.Minimized &&
                size.Width > 0 && size.Height > 0;
            if (tile.Exposed)
            {
                var scale = TileWindow.GetDpiForWindow(parent) / 96.0;
                var bounds = new Rect(0, 0, size.Width / scale, size.Height / scale);
                tile.View.Place(bounds, bounds, scale);
            }
            Configure(tile);
        }
        result.Destroying += (_, _) =>
        {
            searches.Remove(tile);
            tile.CancelMedia();
            tile.View.Close();
        };
        result.Changed += (_, _) => Resize();
        result.Show();
        Resize();
    }
}
