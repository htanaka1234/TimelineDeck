using System.Drawing;
using Xunit;

namespace TimelineDeck.Lite;

public class PositionTests
{
    [Fact]
    public void RestoreKeepsClosedBoundsAndIgnoresDeletedAndRepeatedDecks()
    {
        using var folder = new TemporaryFolder();
        var positions = new Positions(folder.Path);
        var normal = new Rectangle(-1200, 80, 800, 660);
        positions.Set("closed", normal, false);
        positions.Set("visible", normal, true);
        positions.Set("gone", normal, false);
        positions.Save(["gone", "visible", "visible"], ["visible", "closed", "gone"]);
        positions.Save([], ["closed", "visible"]);
        var restored = new Positions(folder.Path);
        Assert.Equal(["visible"], restored.Restore(["visible", "closed"], "closed"));
        Assert.Equal(new Placement(normal, true), restored.Get("visible"));
        Assert.Equal(new Placement(normal, false), restored.Get("closed"));
        Assert.Null(restored.Get("gone"));
        File.WriteAllText(Path.Combine(folder.Path, "positions.json"), "{");
        Assert.Equal(["closed"], restored.Restore(["visible", "closed"], "closed"));
        Assert.Null(restored.Get("closed"));
    }

    sealed class TemporaryFolder : IDisposable
    {
        readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("lite-position-");
        public string Path => folder.FullName;
        public void Dispose() => folder.Delete(true);
    }

    [Fact]
    public void PreserveVisibleSpansAndMoveBeforeShrinkingAfterDisplayChange()
    {
        Rectangle main = new(0, 30, 1440, 870), left = new(-1280, 0, 1280, 1024);
        Rectangle span = new(-900, 30, 1900, 700);
        Assert.Equal(span, Positions.Fit(span, [main, left]));
        Assert.Equal(span, Positions.Fit(span with { Y = 0 }, [main, left]));
        Assert.Equal(new Rectangle(0, 30, 950, 700), Positions.Fit(span with { Width = 950 }, [main]));
        Assert.Equal(main, Positions.Fit(span with { Height = 1400 }, [main]));
        Assert.Equal(new Rectangle(0, 30, 640, 320), Positions.Fit(new(0, 30, 320, 300), [main], 640, 320));
    }

    [Fact]
    public void RestoreOnSmallerDisplayWhereWindowWasDropped()
    {
        Rectangle main = new(0, 0, 1920, 1152), left = new(-1280, 0, 1280, 720);
        Rectangle dropped = new(-1200, 40, 1100, 900);
        Assert.Equal(new Rectangle(-1200, 0, 1100, 720), Positions.Fit(dropped, [main, left]));
    }

    [Fact]
    public void AGapBetweenStackedDisplaysIsNotUsableSpace()
    {
        Rectangle top = new(0, -900, 1400, 900), bottom = new(0, 0, 1400, 900);
        Rectangle span = new(100, -400, 600, 700);
        Assert.Equal(span, Positions.Fit(span, [bottom, top]));
        Assert.Equal(span with { Y = -720 }, Positions.Fit(span, [bottom, top with { Height = 880 }]));
    }

    [Fact]
    public void PreviewStaysOnPointerDisplayEvenAtSharedEdge()
    {
        Rectangle left = new(-1280, 0, 1280, 900), right = new(0, 0, 1440, 900);
        Assert.Equal(new Rectangle(-640, 200, 640, 700),
            Positions.Preview(new(-1, 700), new(640, 700), [right, left]));
        Assert.Equal(new Rectangle(0, 150, 640, 700),
            Positions.Preview(new(0, 150), new(640, 700), [left, right]));
    }
}
