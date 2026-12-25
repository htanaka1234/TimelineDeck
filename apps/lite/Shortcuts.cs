using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

// The two shortcuts read before a page sees the key. The rest are handled by keyAction
// in packages/core/src/shortcuts.ts, which also defines the names and defaults used here.
static class Shortcuts
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int ToUnicode(uint key, uint scan, byte[] state, [Out] char[] text, int size, uint flags);

    static string? Name(uint key, bool shift)
    {
        switch (key)
        {
            case >= 'A' and <= 'Z': return ((char)key).ToString();
            case >= 0x70 and <= 0x87: return "F" + (key - 0x6f);
            case 0x08: return "Backspace";
            case 0x09: return "Tab";
            case 0x0d: return "Enter";
            case 0x20: return "Space";
            case 0x21: return "PageUp";
            case 0x22: return "PageDown";
            case 0x23: return "End";
            case 0x24: return "Home";
            case 0x25: return "ArrowLeft";
            case 0x26: return "ArrowUp";
            case 0x27: return "ArrowRight";
            case 0x28: return "ArrowDown";
            case 0x2d: return "Insert";
            case 0x2e: return "Delete";
        }
        var state = new byte[256];
        if (shift) state[16] = 0x80;
        var text = new char[4];
        // Flag 4 leaves the keyboard state alone, so a dead key being typed is kept.
        return ToUnicode(key, 0, state, text, text.Length, 4) == 1 && !char.IsControl(text[0]) ? text[0].ToString() : null;
    }

    public static string? Combo(uint key, bool control, bool shift) => Name(key, shift) is { } name
        ? (control ? "Ctrl+" : "") + (shift && (name.Length > 1 || char.IsAsciiLetter(name[0])) ? "Shift+" : "") + name
        : null;

    public static bool Uses(JsonNode? prefs, string action, string? combo)
    {
        if (combo == null) return false;
        if (prefs?["shortcuts"]?[action] is JsonArray keys) return keys.Any(key => (string?)key == combo);
        return action == "quit" ? combo is "Ctrl+Q" or "Ctrl+Shift+Q" : combo == "F11";
    }
}
