using System.Text.Json;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

// One session per navigation. A request sequence is local to one document.
sealed class Bridge(string role = "deck")
{
    string? session;
    int last;
    public void Reset()
    {
        session = null;
        last = 0;
    }

    public static JsonObject? Parse(string text)
    {
        if (text.Length > 4 * 1024 * 1024) return null;
        try
        {
            if (JsonNode.Parse(text) is JsonObject msg && msg["v"] is JsonValue v && v.TryGetValue<int>(out var version) && version == 1)
                return msg;
        }
        catch (JsonException) { }
        return null;
    }

    public bool Accept(string id, string method, JsonObject parameters, string deck)
    {
        var parts = id.Split('/');
        if (parts.Length != 2 || !Guid.TryParseExact(parts[0], "D", out _) || !int.TryParse(parts[1], out var seq)) return false;
        if (method == "hello")
        {
            if (session != null || parameters["role"]?.ToString() != role || seq != 1) return false;
            session = parts[0];
        }
        if (parts[0] != session || seq <= last) return false;
        last = seq;
        return method != "change" || parameters["deck"]?.ToString() == deck;
    }

    public static bool WebUrl(string? value) => Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        uri.Scheme is "http" or "https" && uri.UserInfo.Length == 0 && uri.Host.Length > 0;

    public static bool Matches(JsonObject mount, JsonNode column)
    {
        if (mount["key"]?.ToString() != column["id"]?.ToString() ||
            mount["profile"]?.ToString() != column["profile"]?.ToString() ||
            mount["url"]?.ToString() != column["url"]?.ToString()) return false;
        if (column["kind"]?.ToString() == "web")
            return mount["mode"]?.ToString() == "web" && (column["url"]?.ToString() == "" || WebUrl(column["url"]?.ToString()));
        return mount["mode"]?.ToString() == "column" &&
            Uri.TryCreate(mount["url"]?.ToString(), UriKind.Absolute, out var url) &&
            url.Scheme == "https" && url.IsDefaultPort && url.Host is "x.com" or "twitter.com";
    }
}
