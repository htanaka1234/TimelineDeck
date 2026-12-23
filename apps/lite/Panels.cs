using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed class Panels
{
    abstract record Panel(string Profile);
    sealed record Login(string Id) : Panel(Id);
    sealed record Setup(string Id) : Panel(Id);
    sealed record Compose(string Id) : Panel(Id);
    sealed record Search(string Id, string Url) : Panel(Id);

    readonly HashSet<string> retired = new();
    Panel? current;

    public bool Active => current != null;
    public string? Pending => current is Login or Setup ? current.Profile : null;
    public bool CanRegister(string id) => current is Setup setup && setup.Profile == id;
    public void Reset() => current = null;

    public void Retire(string id)
    {
        retired.Add(id);
        if (current?.Profile == id) Reset();
    }

    static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    bool Registered(JsonObject state, string id) =>
        !retired.Contains(id) && state["profiles"] is JsonArray profiles &&
        profiles.OfType<JsonObject>().Any(p => Text(p["id"]) == id);

    static bool Allowed(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == "https" &&
        uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Host is "x.com" or "twitter.com";

    public bool Open(JsonObject panel, JsonObject state)
    {
        var mode = Text(panel["mode"]);
        bool Available(string id) => Registered(state, id) || id == "demo" && state["profiles"] is JsonArray { Count: 0 };
        switch (mode)
        {
            case "login":
            case "setup":
                if (panel["profile"] is not JsonObject profile || Text(profile["id"]) is not string id ||
                    !Guid.TryParseExact(id, "D", out var guid) || guid.ToString() != id ||
                    retired.Contains(id) || Registered(state, id)) return false;
                if (mode == "setup" && Pending != id) return false;
                if (mode == "login" && Pending != null && Pending != id) return false;
                current = mode == "login" ? new Login(id) : new Setup(id);
                break;
            case "compose":
                if (Text(panel["profile"]) is not string author || !Available(author) ||
                    Text(panel["deck"]) != Text(state["active"])) return false;
                current = new Compose(author);
                break;
            case "search":
                if (Text(panel["profile"]) is not string owner || !Available(owner) ||
                    Text(panel["url"]) is not string url || (url != "" && !Allowed(url))) return false;
                current = new Search(owner, url);
                break;
            case null:
                return false;
            default:
                Reset();
                break;
        }
        return true;
    }

    public bool Matches(JsonObject mount, JsonObject state)
    {
        if (Text(mount["profile"]) is not string id || Text(mount["url"]) is not string url) return false;
        return (current, Text(mount["mode"]), Text(mount["key"])) switch
        {
            (Login login, "login", "login") => login.Profile == id && !Registered(state, id) &&
                url == "https://x.com/i/flow/login",
            (Compose compose, "compose", "compose") => compose.Profile == id && Registered(state, id) &&
                url == "https://x.com/compose/post",
            (Search search, "search", "search") => search.Profile == id && Registered(state, id) &&
                url != "" && search.Url == url,
            (null, "search", "quick") => Registered(state, id) && Allowed(url),
            _ => false
        };
    }
}
