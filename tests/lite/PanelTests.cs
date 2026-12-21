using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class PanelTests
{
    static JsonObject Login(string id, string mode = "login") =>
        new() { ["mode"] = mode, ["profile"] = new JsonObject { ["id"] = id } };

    static JsonObject Mount(string mode, string id, string url) =>
        new() { ["mode"] = mode, ["key"] = mode, ["profile"] = id, ["url"] = url };

    readonly string a = Guid.NewGuid().ToString();
    readonly string b = Guid.NewGuid().ToString();
    readonly Panels panels = new();

    [Fact]
    public void OnlyThePendingAccountCanUseLoginAndCompleteSetup()
    {
        var state = new JsonObject { ["profiles"] = new JsonArray(new JsonObject { ["id"] = b }) };
        var mount = Mount("login", a, "https://x.com/i/flow/login");
        Assert.False(panels.Open(Login(b), state));
        Assert.False(panels.Open(Login(a, "setup"), state));
        Assert.True(panels.Open(Login(a), state));
        Assert.True(panels.Matches(mount, state));
        Assert.False(panels.CanRegister(a));
        mount["profile"] = b;
        Assert.False(panels.Matches(mount, state));
        mount["profile"] = a;
        mount["url"] = "https://x.com/home";
        Assert.False(panels.Matches(mount, state));
        Assert.False(panels.Open(Login(Guid.NewGuid().ToString(), "setup"), state));
        Assert.True(panels.Open(Login(a, "setup"), state));
        Assert.True(panels.CanRegister(a));
        Assert.False(panels.CanRegister(b));
        panels.Retire(a);
        Assert.False(panels.CanRegister(a));
        Assert.False(panels.Open(Login(a), state));
    }

    [Fact]
    public void ClosingOrSwitchingSearchRejectsLateResults()
    {
        var state = new JsonObject
        {
            ["profiles"] = new JsonArray(new JsonObject { ["id"] = a }, new JsonObject { ["id"] = b })
        };
        var first = Mount("search", a, "https://x.com/search?q=one");
        var second = Mount("search", b, "https://x.com/search?q=one");
        Assert.True(panels.Open(first, state));
        Assert.True(panels.Matches(first, state));
        Assert.True(panels.Open(second, state));
        Assert.False(panels.Matches(first, state));
        Assert.True(panels.Matches(second, state));
        panels.Reset();
        Assert.False(panels.Matches(second, state));
        second["key"] = "quick";
        Assert.True(panels.Matches(second, state));
        second["url"] = "https://x.com.invalid/";
        Assert.False(panels.Matches(second, state));
        Assert.False(panels.Open(second, state));
    }
}
