using System.ComponentModel;
using System.Diagnostics;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

static class Links
{
    sealed record Browser(string Id, string Name, string Path, string? Profile = null);

    static IEnumerable<Browser> Installed()
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] roots = [Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), local];
        (string Id, string Name, string File)[] known = [
            ("edge", "Microsoft Edge", @"Microsoft\Edge\Application\msedge.exe"),
            ("chrome", "Google Chrome", @"Google\Chrome\Application\chrome.exe"),
            ("firefox", "Mozilla Firefox", @"Mozilla Firefox\firefox.exe"),
            ("brave", "Brave", @"BraveSoftware\Brave-Browser\Application\brave.exe")
        ];
        foreach (var (id, name, file) in known)
        {
            var path = roots.Where(Path.IsPathFullyQualified).Select(root => Path.Combine(root, file)).FirstOrDefault(File.Exists);
            if (path == null) continue;
            yield return new(id, name, path);
            if (id != "edge") continue;
            yield return new("Default", "Edge · Default", path, "Default");
            var data = Path.Combine(local, @"Microsoft\Edge\User Data");
            if (!Path.IsPathFullyQualified(data) || !Directory.Exists(data)) continue;
            string[] dirs;
            try { dirs = Directory.GetDirectories(data, "Profile *"); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }
            foreach (var dir in dirs)
            {
                var profile = Path.GetFileName(dir);
                if (profile.Length > 8 && profile[8..].All(char.IsAsciiDigit))
                    yield return new(profile, "Edge · " + profile, path, profile);
            }
        }
    }

    static readonly Dictionary<string, Browser> Browsers = Installed().ToDictionary(b => b.Id);

    public static JsonArray Choices()
    {
        var choices = new JsonArray();
        foreach (var b in Browsers.Values)
            choices.Add((JsonNode)new JsonObject { ["id"] = b.Id, ["name"] = b.Name, ["path"] = b.Path });
        return choices;
    }

    internal static string BrowserFor(JsonObject state, string? profile) =>
        (string?)state["profiles"]!.AsArray().FirstOrDefault(p => (string?)p?["id"] == profile)?["edge"]
            ?? (string?)state["prefs"]?["edge"] ?? "";

    internal static ProcessStartInfo? StartInfo(JsonObject state, string url, string? profile)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")
            || uri.UserInfo.Length != 0 || url.Any(char.IsControl)) return null;
        if (!Browsers.TryGetValue(BrowserFor(state, profile), out var browser) || !File.Exists(browser.Path))
            return new(uri.AbsoluteUri) { UseShellExecute = true };
        var info = new ProcessStartInfo(browser.Path);
        if (browser.Profile != null) info.ArgumentList.Add("--profile-directory=" + browser.Profile);
        info.ArgumentList.Add(uri.AbsoluteUri);
        return info;
    }

    public static bool Open(JsonObject state, string url, string? profile)
    {
        if (StartInfo(state, url, profile) is not { } info) return false;
        try
        {
            using var process = Process.Start(info);
            return true;
        }
        catch (Exception e) when (e is Win32Exception or InvalidOperationException or IOException) { return false; }
    }
}
