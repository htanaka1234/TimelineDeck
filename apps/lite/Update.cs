using System.IO.Compression;
using System.Net.Http;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace TimelineDeck.Lite;

static class Update
{
    public const string Product = "TimelineDeck.Air";
    const string Releases = "https://github.com/htanaka1234/TimelineDeck-Air/releases/";
    const int FeedLimit = 64 * 1024, ZipLimit = 256 * 1024 * 1024, ExpandedLimit = 800 * 1024 * 1024;

    static string Architecture(string arch) => arch is "x64" or "arm64" ? arch : throw new InvalidDataException("Unsupported CPU");
    public static string Feed(string arch) => $"{Releases}latest/download/air-{Architecture(arch)}.json";

    public static System.Diagnostics.ProcessStartInfo WinGet(string local, string id)
    {
        if (!Regex.IsMatch(id, @"\A[A-Za-z0-9_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+\z") || !Path.IsPathFullyQualified(local))
            throw new InvalidDataException("Invalid WinGet configuration");
        return new(Path.Combine(local, "Microsoft", "WindowsApps", "winget.exe"))
        {
            UseShellExecute = false,
            ArgumentList = { "upgrade", "--id", id, "--exact" }
        };
    }

    static Version Stable(string version)
    {
        if (!Version.TryParse(version, out var v) || v.Build < 0 || v.Revision >= 0 || v.ToString() != version)
            throw new InvalidDataException("Expected a stable version");
        return v;
    }

    static JsonElement Metadata(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
            if (doc.RootElement.ValueKind == JsonValueKind.Object && Text(doc.RootElement, "product") == Product)
                return doc.RootElement.Clone();
        }
        catch (JsonException ex) { throw new InvalidDataException("Invalid release metadata", ex); }
        throw new InvalidDataException("Wrong product");
    }

    static string Text(JsonElement data, string name) =>
        data.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()! : throw new InvalidDataException(name);

    public sealed class Candidate
    {
        public string Version { get; }
        public string Arch { get; }
        public string Url { get; }
        public string Sha256 { get; }
        public long Size { get; }
        internal string Folder => $"TimelineDeck-Air-{Version}-win-{Arch}";

        internal Candidate(string json, string arch)
        {
            var data = Metadata(json);
            Version = Text(data, "version");
            Stable(Version);
            Arch = Architecture(arch);
            Url = $"{Releases}download/v{Version}/{Folder}.zip";
            Sha256 = Text(data, "sha256");
            if (Text(data, "arch") != Arch || Text(data, "url") != Url ||
                Sha256.Length != 64 || !Sha256.All(Uri.IsHexDigit) ||
                !data.TryGetProperty("size", out var size) || size.ValueKind != JsonValueKind.Number ||
                !size.TryGetInt64(out long bytes) || bytes is <= 0 or > ZipLimit)
                throw new InvalidDataException("Invalid Air release asset");
            Size = bytes;
        }
    }

    public static Candidate? Check(string json, string currentVersion, string arch)
    {
        var candidate = new Candidate(json, arch);
        var parts = currentVersion.Split('-', 2);
        int delta = Stable(candidate.Version).CompareTo(Stable(parts[0]));
        return delta > 0 || delta == 0 && parts.Length == 2 ? candidate : null;
    }

    static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });

    internal static bool AllowedRedirect(Uri target, string url)
    {
        if (!target.IsAbsoluteUri || target.Scheme != "https" || !target.IsDefaultPort || target.UserInfo != "") return false;
        if (target.Host == "release-assets.githubusercontent.com") return true;
        if (!url.StartsWith(Releases + "latest/download/", StringComparison.Ordinal)) return false;
        var prefix = Releases + "download/v";
        var suffix = url[url.LastIndexOf('/')..];
        var next = target.AbsoluteUri;
        return next.StartsWith(prefix, StringComparison.Ordinal) && next.EndsWith(suffix, StringComparison.Ordinal)
            && next.Length > prefix.Length + suffix.Length &&
            Version.TryParse(next[prefix.Length..^suffix.Length], out _);
    }

    static async Task<HttpResponseMessage> Request(string url, long limit, CancellationToken token)
    {
        var next = new Uri(url);
        for (int i = 0; i < 3; i++)
        {
            var response = await Client.GetAsync(next, HttpCompletionOption.ResponseHeadersRead, token);
            if (response.StatusCode == System.Net.HttpStatusCode.OK && !(response.Content.Headers.ContentLength > limit))
                return response;
            using (response)
            {
                if ((int)response.StatusCode is not (301 or 302 or 303 or 307 or 308) ||
                    response.Headers.Location is not { } location || !AllowedRedirect(location, url)) break;
                next = location;
            }
        }
        throw new InvalidDataException("Unexpected release response");
    }

    public static async Task<Candidate?> Fetch(string currentVersion, string arch, CancellationToken token = default)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(60));
        using var response = await Request(Feed(arch), FeedLimit, timeout.Token);
        var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
        var bytes = new byte[FeedLimit + 1];
        int n = await stream.ReadAtLeastAsync(bytes, bytes.Length, false, timeout.Token);
        if (n > FeedLimit) throw new InvalidDataException("Feed too large");
        return Check(Encoding.UTF8.GetString(bytes, 0, n), currentVersion, arch);
    }

    public static async Task<Prepared> Download(Candidate candidate, string parentFolder, CancellationToken token = default)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromMinutes(5));
        using var response = await Request(candidate.Url, candidate.Size, timeout.Token);
        return await Prepare(candidate, await response.Content.ReadAsStreamAsync(timeout.Token), parentFolder, timeout.Token);
    }

    internal static async Task Copy(Stream input, Stream output, long size, byte[] buffer, CancellationToken token)
    {
        while (true)
        {
            int n = await input.ReadAsync(buffer.AsMemory(0, (int)Math.Min(size + 1, buffer.Length)), token);
            if (n > size || n == 0 && size != 0) throw new InvalidDataException("Unexpected file length");
            if (n == 0) return;
            await output.WriteAsync(buffer.AsMemory(0, n), token);
            size -= n;
        }
    }

    public static async Task<string> Install(Candidate candidate, Stream source, string parentFolder, CancellationToken token = default)
    {
        using var prepared = await Prepare(candidate, source, parentFolder, token);
        return prepared.Apply();
    }

    public sealed class Prepared(string stage, string destination) : IDisposable
    {
        bool applied;
        public string Apply()
        {
            Directory.Move(stage, destination);
            applied = true;
            return Path.Combine(destination, "Air.exe");
        }

        public void Dispose()
        {
            if (!applied && Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }

    public static async Task<Prepared> Prepare(Candidate candidate, Stream source, string parentFolder, CancellationToken token = default)
    {
        var parent = Path.GetFullPath(parentFolder);
        var destination = Path.Combine(parent, candidate.Folder);
        if (Path.Exists(destination)) throw new IOException("Version already exists");
        var stage = Path.Combine(parent, ".lite-" + Guid.NewGuid());
        Directory.CreateDirectory(parent);
        var buffer = new byte[81920];
        using var zip = new FileStream(stage + ".zip", FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None,
            4096, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        await Copy(source, zip, candidate.Size, buffer, token);
        zip.Position = 0;
        var digest = await SHA256.HashDataAsync(zip, token);
        if (!Convert.ToHexString(digest).Equals(candidate.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("ZIP checksum mismatch");
        zip.Position = 0;
        using var archive = new ZipArchive(zip, ZipArchiveMode.Read, true);
        if (archive.Entries.Count > 5000) throw new InvalidDataException("Too many entries");
        Directory.CreateDirectory(stage);
        try
        {
            long remaining = ExpandedLimit;
            foreach (var entry in archive.Entries)
            {
                token.ThrowIfCancellationRequested();
                var name = entry.FullName;
                bool directory = name.EndsWith('/');
                var parts = (directory ? name[..^1] : name).Split('/');
                if (parts.Any(UnsafePart) || ((entry.ExternalAttributes >> 16) & 0xf000) == 0xa000 ||
                    (entry.ExternalAttributes & (int)FileAttributes.ReparsePoint) != 0 ||
                    entry.Length > remaining || directory && entry.Length != 0)
                    throw new InvalidDataException("Unsafe ZIP entry");
                if (directory) continue;
                remaining -= entry.Length;
                var path = Path.Combine(stage, name);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                using var input = entry.Open();
                using var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, true);
                await Copy(input, output, entry.Length, buffer, token);
            }
            Validate(stage, candidate);
            token.ThrowIfCancellationRequested();
            return new Prepared(stage, destination);
        }
        catch
        {
            Directory.Delete(stage, true);
            throw;
        }
    }

    internal static bool UnsafePart(string part) => part.Length == 0 || part.EndsWith('.') || part.EndsWith(' ') ||
        part.Any(c => c < ' ' || "\\:*\"?<>|".Contains(c)) ||
        Regex.IsMatch(part, @"^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    static void Validate(string stage, Candidate candidate)
    {
        var path = Path.Combine(stage, "air-product.json");
        if (!File.Exists(path) || new FileInfo(path).Length > FeedLimit) throw new InvalidDataException("Missing product metadata");
        var data = Metadata(File.ReadAllText(path));
        if (Text(data, "version") != candidate.Version || Text(data, "arch") != candidate.Arch)
            throw new InvalidDataException("Wrong ZIP metadata");
        foreach (var file in new[] { "dist/guest.js", "dist/guest-light.js", "dist/timeline.js", "dist/words.js", "dist/extension-tab.js", "dist/extension-page.js", "dist/ui/ui.js" })
            if (!File.Exists(Path.Combine(stage, file)) || new FileInfo(Path.Combine(stage, file)).Length == 0)
                throw new InvalidDataException("Missing Air script: " + file);
        using var exe = File.OpenRead(Path.Combine(stage, "Air.exe"));
        using var pe = new PEReader(exe);
        if (pe.PEHeaders.PEHeader == null || pe.PEHeaders.IsDll ||
            pe.PEHeaders.CoffHeader.Machine != (candidate.Arch == "arm64" ? Machine.Arm64 : Machine.Amd64))
            throw new InvalidDataException("Wrong Air executable");
    }
}
