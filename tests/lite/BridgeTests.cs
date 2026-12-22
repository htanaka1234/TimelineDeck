using Xunit;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

public class BridgeTests
{
    [Fact]
    public void OnlyCurrentDocumentCanRequestChangesOnce()
    {
        var bridge = new Bridge();
        var session = Guid.NewGuid() + "/";
        var hello = new JsonObject { ["role"] = "deck" };
        var change = new JsonObject { ["deck"] = "A" };
        Assert.False(bridge.Accept(session + 1, "boot", new(), "A"));
        Assert.True(bridge.Accept(session + 1, "hello", hello, "A"));
        Assert.False(bridge.Accept(session + 2, "change", change, "B"));
        Assert.True(bridge.Accept(session + 3, "change", change, "A"));
        Assert.False(bridge.Accept(session + 3, "change", change, "A"));
        Assert.False(bridge.Accept(session + 2, "change", change, "A"));
        bridge.Reset();
        Assert.False(bridge.Accept(session + 4, "change", change, "A"));
    }

    [Fact]
    public void LayoutMustMatchTheRegisteredColumn()
    {
        var column = new JsonObject { ["id"] = "1", ["profile"] = "A", ["url"] = "https://x.com/home" };
        var mount = new JsonObject { ["mode"] = "column", ["key"] = "1", ["profile"] = "A", ["url"] = "https://x.com/home" };
        Assert.True(Bridge.Matches(mount, column));
        mount["profile"] = "B";
        Assert.False(Bridge.Matches(mount, column));
        mount["profile"] = "A";
        column["id"] = "2";
        Assert.False(Bridge.Matches(mount, column));
        column["id"] = "1";
        column["url"] = "https://x.com.invalid/";
        mount["url"] = "https://x.com.invalid/";
        Assert.False(Bridge.Matches(mount, column));
    }

    [Fact]
    public void WebColumnsNeverSelectTheXBridgeEvenOnX()
    {
        var column = new JsonObject { ["id"] = "1", ["kind"] = "web", ["profile"] = "A", ["url"] = "https://x.com/home" };
        var mount = new JsonObject { ["key"] = "1", ["mode"] = "column", ["profile"] = "A", ["url"] = "https://x.com/home" };
        Assert.False(Bridge.Matches(mount, column));
        mount["mode"] = "web";
        Assert.True(Bridge.Matches(mount, column));
        foreach (var url in new[] { "javascript:alert(1)", "file:///c:/deck", "https://user@example.com/" })
        {
            column["url"] = url;
            mount["url"] = url;
            Assert.False(Bridge.Matches(mount, column));
        }
        column["kind"] = "home";
        Assert.False(Bridge.Matches(mount, column));
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("{\"v\":2}")]
    [InlineData("{\"v\":\"1\"}")]
    public void RejectsInvalidEnvelope(string text) => Assert.Null(Bridge.Parse(text));
}
