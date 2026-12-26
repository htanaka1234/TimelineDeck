using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace TimelineDeck.Lite;

// The wire protocol uses lower-case keys and heterogeneous event payloads.
sealed record Response(string? id, object? result, int v = 1, string kind = "response");
sealed record Failure(string id, string error, int v = 1, string kind = "response");
sealed record Message(string name, object payload, int v = 1, string kind = "event");
sealed record Arguments(object?[] args);
sealed record Hello(string[] capabilities, int v = 1);
sealed record Signal(string key, string type, string? value,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? profile = null);
sealed record DeckSnapshot(JsonObject state, int revision, string[] open, bool? topmost = null);
sealed record BootData(JsonObject state, int revision, string[] open, JsonObject avatars, bool idle, object[] limits, BootInfo info, string? warning = null, bool maximized = false, bool firstLogin = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] JsonObject? panel = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] JsonArray? demoPosts = null, bool fullscreen = false, bool? topmost = null);
sealed record BootInfo(RuntimeInfo runtime, string version = "0.1", string arch = "x64", bool english = false,
    bool dark = false, bool hideLoadedPlaceholder = true, JsonArray? browsers = null,
    string? data = null, string? settingsFile = null, StoragePaths? storage = null, bool feed = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? packageManager = null);
sealed record StoragePaths(string profile, string session);
sealed record RuntimeInfo(string name, string version);
sealed record ProcessStart(string kind, double ms);

[JsonSerializable(typeof(Response))]
[JsonSerializable(typeof(Failure))]
[JsonSerializable(typeof(Message))]
[JsonSerializable(typeof(Arguments))]
[JsonSerializable(typeof(Hello))]
[JsonSerializable(typeof(Signal))]
[JsonSerializable(typeof(DeckSnapshot))]
[JsonSerializable(typeof(BootData))]
[JsonSerializable(typeof(ProcessStart[]))]
[JsonSerializable(typeof(int))]
[JsonSerializable(typeof(uint))]
[JsonSerializable(typeof(long))]
[JsonSerializable(typeof(double[]))]
[JsonSerializable(typeof(Dictionary<string, double>))]
[JsonSerializable(typeof(Dictionary<string, string>))]
[JsonSerializable(typeof(Dictionary<string, object>))]
partial class LiteJson : JsonSerializerContext
{
    public static string Encode(object data) => JsonSerializer.Serialize(data, Default.Object);
}
