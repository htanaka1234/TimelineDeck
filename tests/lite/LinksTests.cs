using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class LinksTests : IDisposable
{
    readonly string directory = Directory.CreateTempSubdirectory().FullName;
    public void Dispose() => Directory.Delete(directory, true);

    readonly JsonObject state = JsonNode.Parse("""
        {"prefs":{"edge":"Profile 1"},"profiles":[{"id":"A","edge":""},{"id":"B"}]}
        """)!.AsObject();

    [Fact]
    public void ExplicitSystemDefaultOverridesGlobalBrowser()
    {
        Assert.Equal("Profile 1", Links.BrowserFor(state, null));
        Assert.Equal("Profile 1", Links.BrowserFor(state, "B"));
        Assert.True(new Links(directory).StartInfo(state, "https://example.org/", "A")!.UseShellExecute);
        state["profiles"]![0]!["edge"] = "Default";
        Assert.Equal("Default", Links.BrowserFor(state, "A"));
    }

    [Fact]
    public void SettingsCannotProvideAnExecutable()
    {
        state["prefs"]!["edge"] = @"C:\Windows\System32\cmd.exe";
        var info = new Links(directory).StartInfo(state, "https://example.org/?a=1&b=2", "B")!;
        Assert.True(info.UseShellExecute);
        Assert.Equal("https://example.org/?a=1&b=2", info.FileName);
    }

    [Fact]
    public void PickedBrowserIsLocalAndRestoredById()
    {
        if (!OperatingSystem.IsWindows()) return;
        const string url = "https://example.org/?a=1&b=2";
        var path = Path.Combine(directory, "テスト Browser.exe");
        File.WriteAllText(path, "fixture");
        var links = new Links(directory);
        Assert.Throws<InvalidDataException>(() => links.Select(path + " --flag"));
        var id = links.Select(path);
        Assert.Matches("^browser-[0-9a-f]{64}$", id);
        Assert.Equal(id, links.Select(path));
        state["prefs"]!["edge"] = id;
        var restored = new Links(directory);
        var choice = Assert.Single(restored.Choices(), b => (string?)b!["id"] == id);
        Assert.Equal(path, (string?)choice!["path"]);
        var info = restored.StartInfo(state, url, "B")!;
        Assert.False(info.UseShellExecute);
        Assert.Equal(path, info.FileName);
        Assert.Equal(url, Assert.Single(info.ArgumentList));
        Assert.True(restored.StartInfo(state, url, "A")!.UseShellExecute);
        Assert.True(new Links(Path.Combine(directory, "other")).StartInfo(state, url, "B")!.UseShellExecute);
        File.Delete(path);
        Assert.True(restored.StartInfo(state, url, "B")!.UseShellExecute);
    }

    [Theory]
    [InlineData("file:///C:/Windows/")]
    [InlineData("https://user:password@example.org/")]
    [InlineData("javascript:alert(1)")]
    public void RejectsUnsafeUrls(string url) => Assert.Null(new Links(directory).StartInfo(state, url, "A"));
}
