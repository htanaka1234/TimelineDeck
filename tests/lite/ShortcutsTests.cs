using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class ShortcutsTests
{
    [Theory]
    [InlineData(0x7a, false, false, "F11")]
    [InlineData('Q', true, false, "Ctrl+Q")]
    [InlineData('Q', true, true, "Ctrl+Shift+Q")]
    [InlineData(0x21, true, false, "Ctrl+PageUp")]
    public void NamesMatchTheStoredKeys(int key, bool control, bool shift, string expected) =>
        Assert.Equal(expected, Shortcuts.Combo((uint)key, control, shift));

    [Fact]
    public void ChangedKeysReplaceTheDefaults()
    {
        var prefs = JsonNode.Parse("""{"shortcuts":{"quit":[],"fullscreen":["Ctrl+Shift+F","F8"]}}""");
        Assert.True(Shortcuts.Uses(null, "quit", "Ctrl+Q"));
        Assert.True(Shortcuts.Uses(null, "quit", "Ctrl+Shift+Q"));
        Assert.True(Shortcuts.Uses(JsonNode.Parse("{}"), "fullscreen", "F11"));
        Assert.False(Shortcuts.Uses(prefs, "quit", "Ctrl+Q"));
        Assert.False(Shortcuts.Uses(prefs, "fullscreen", "F11"));
        Assert.True(Shortcuts.Uses(prefs, "fullscreen", "F8"));
        Assert.False(Shortcuts.Uses(prefs, "fullscreen", null));
    }
}
