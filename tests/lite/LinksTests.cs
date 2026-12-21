using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class LinksTests
{
    readonly JsonObject state = JsonNode.Parse("""
        {"prefs":{"edge":"Profile 1"},"profiles":[{"id":"A","edge":""},{"id":"B"}]}
        """)!.AsObject();

    [Fact]
    public void ExplicitSystemDefaultOverridesGlobalBrowser()
    {
        Assert.Equal("Profile 1", Links.BrowserFor(state, null));
        Assert.Equal("Profile 1", Links.BrowserFor(state, "B"));
        Assert.True(Links.StartInfo(state, "https://example.org/", "A")!.UseShellExecute);
        state["profiles"]![0]!["edge"] = "Default";
        Assert.Equal("Default", Links.BrowserFor(state, "A"));
    }

    [Fact]
    public void SettingsCannotProvideAnExecutable()
    {
        state["prefs"]!["edge"] = @"C:\Windows\System32\cmd.exe";
        var info = Links.StartInfo(state, "https://example.org/?a=1&b=2", "B")!;
        Assert.True(info.UseShellExecute);
        Assert.Equal("https://example.org/?a=1&b=2", info.FileName);
    }

    [Theory]
    [InlineData("file:///C:/Windows/")]
    [InlineData("https://user:password@example.org/")]
    [InlineData("javascript:alert(1)")]
    public void RejectsUnsafeUrls(string url) => Assert.Null(Links.StartInfo(state, url, "A"));
}
