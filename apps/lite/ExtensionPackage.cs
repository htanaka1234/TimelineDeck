using System.Buffers.Binary;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace TimelineDeck.Lite;

static class ExtensionPackage
{
    // Chromium components/crx_file/crx_verifier.cc, kPublisherKeyHash (production).
    const string Publisher = "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf";
    const int PackageLimit = 48 * 1024 * 1024;
    static readonly HttpClient Client = new(new HttpClientHandler { UseCookies = false });

    static async Task<byte[]> Download(string url, int limit)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.UserAgent.ParseAdd("TimelineDeck-Air");
        using var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        response.EnsureSuccessStatusCode();
        await response.Content.LoadIntoBufferAsync(limit, timeout.Token);
        return await response.Content.ReadAsByteArrayAsync(timeout.Token);
    }

    public static async Task<string> Fetch(string url, string emptyDirectory, string browserVersion,
        Func<string[], Task<int>>? choose = null)
    {
        var source = new Uri(url);
        var path = source.AbsolutePath.Trim('/');
        if (source.Host == "github.com")
        {
            var repo = path.EndsWith(".git", StringComparison.Ordinal) ? path[..^4] : path;
            var release = await Download($"https://api.github.com/repos/{repo}/releases/latest", 2 * 1024 * 1024);
            var asset = await SelectAsset(repo, release, choose);
            var data = await Download(asset, PackageLimit);
            return await Task.Run(() => Extract(data, emptyDirectory));
        }
        var id = path.Split('/')[^1];
        if (!Regex.IsMatch(id, @"\A[a-p]{32}\z")) throw new InvalidDataException("Invalid Chrome Web Store ID");
        var query = Uri.EscapeDataString($"id={id}&installsource=ondemand&uc");
        var crx = await Download("https://clients2.google.com/service/update2/crx?response=redirect&prodversion="
            + Uri.EscapeDataString(browserVersion) + "&acceptformat=crx3&x=" + query, PackageLimit);
        return await Task.Run(() => UnpackStore(crx, id, emptyDirectory, Publisher));
    }

    internal static async Task<string> SelectAsset(string repo, byte[] release, Func<string[], Task<int>>? choose)
    {
        using var doc = JsonDocument.Parse(release);
        var prefix = $"https://github.com/{repo}/releases/download/";
        var assets = new List<(string Name, string Url)>();
        foreach (var file in doc.RootElement.GetProperty("assets").EnumerateArray())
        {
            var name = file.GetProperty("name").GetString();
            var url = file.GetProperty("browser_download_url").GetString();
            if (name != null && Path.GetExtension(name).ToLowerInvariant() is ".zip" or ".crx" &&
                Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
                uri.AbsoluteUri.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                assets.Add((name, uri.AbsoluteUri));
        }
        if (assets.Count == 0) throw new InvalidDataException("No ZIP or CRX release assets");
        if (assets.Count == 1) return assets[0].Url;
        if (choose == null) throw new InvalidDataException("Choose a release file with a manual update");
        int index = await choose(assets.Select(asset => asset.Name).ToArray());
        if (index < 0 || index >= assets.Count) throw new OperationCanceledException();
        return assets[index].Url;
    }

    static int ArchiveOffset(byte[] data, bool store)
    {
        if (!store && !data.AsSpan().StartsWith("Cr24"u8)) return 0;
        if (data.Length < 12 || !data.AsSpan().StartsWith("Cr24"u8)) throw new InvalidDataException("Expected CRX");
        uint Number(int offset) => BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(offset));
        long end = Number(4) switch
        {
            3 => 12L + Number(8),
            2 when !store && data.Length >= 16 => 16L + Number(8) + Number(12),
            _ => throw new InvalidDataException("Unsupported CRX version")
        };
        if (end > 1024 * 1024 || end >= data.Length) throw new InvalidDataException("Invalid CRX header");
        return (int)end;
    }

    // The CRX3 header, SignedData and proofs use length-delimited protobuf fields.
    static ILookup<int, byte[]> Fields(byte[] data)
    {
        using var reader = new BinaryReader(new MemoryStream(data));
        var fields = new List<(int Number, byte[] Value)>();
        while (reader.BaseStream.Position < data.Length)
        {
            int tag = reader.Read7BitEncodedInt();
            int length = reader.Read7BitEncodedInt();
            if (tag < 8 || (tag & 7) != 2 || length < 0 || length > data.Length - reader.BaseStream.Position ||
                fields.Count >= 64) throw new InvalidDataException("Invalid CRX3 field");
            fields.Add((tag >> 3, reader.ReadBytes(length)));
        }
        return fields.ToLookup(f => f.Number, f => f.Value);
    }

    static byte[] One(ILookup<int, byte[]> fields, int number) =>
        fields[number].Count() == 1 ? fields[number].Single() : throw new InvalidDataException("Invalid CRX3 header");

    static bool Verify(int type, byte[] key, byte[] hash, byte[] signature)
    {
        if (type == 2)
        {
            using var rsa = RSA.Create();
            rsa.ImportSubjectPublicKeyInfo(key, out int read);
            return read == key.Length && rsa.VerifyHash(hash, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        }
        using var ec = ECDsa.Create();
        ec.ImportSubjectPublicKeyInfo(key, out int used);
        return used == key.Length && ec.VerifyHash(hash, signature, DSASignatureFormat.Rfc3279DerSequence);
    }

    internal static async Task<string> UnpackStore(byte[] data, string id, string directory, string publisher)
    {
        int offset = ArchiveOffset(data, true);
        var header = Fields(data[12..offset]);
        var signed = One(header, 10000);
        var raw = One(Fields(signed), 1);
        if (raw.Length != 16 || raw.Length * 2 != id.Length ||
            raw.Where((b, i) => id[2 * i] != 'a' + (b >> 4) || id[2 * i + 1] != 'a' + (b & 15)).Any())
            throw new InvalidDataException("Chrome Web Store ID mismatch");

        using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        digest.AppendData("CRX3 SignedData\0"u8);
        var size = new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(size, signed.Length);
        digest.AppendData(size);
        digest.AppendData(signed);
        digest.AppendData(data.AsSpan(offset));
        var hash = digest.GetHashAndReset();
        bool store = false;
        string? developer = null;
        if (header[2].Count() + header[3].Count() > 16) throw new InvalidDataException("Too many CRX3 proofs");
        foreach (var type in new[] { 2, 3 })
        foreach (var proof in header[type])
        {
            var parts = Fields(proof);
            var key = One(parts, 1);
            if (!Verify(type, key, hash, One(parts, 2))) throw new InvalidDataException("Invalid CRX3 signature");
            var keyHash = SHA256.HashData(key);
            if (Convert.ToHexStringLower(keyHash) == publisher) store = true;
            else if (keyHash.AsSpan().StartsWith(raw)) developer = Convert.ToBase64String(key);
        }
        if (!store || developer == null) throw new InvalidDataException("Missing Chrome Web Store or developer signature");
        if (await Extract(data, directory, offset) != directory) throw new InvalidDataException("Missing root manifest.json");
        var file = Path.Combine(directory, "manifest.json");
        var manifest = JsonNode.Parse(File.ReadAllText(file))?.AsObject() ?? throw new InvalidDataException("manifest.json");
        if (manifest["key"] is { } keyNode && keyNode.GetValue<string>() != developer)
            throw new InvalidDataException("Chrome Web Store key mismatch");
        manifest["key"] = developer;
        File.WriteAllText(file, manifest.ToJsonString());
        var metadata = Path.Combine(directory, "_metadata");
        if (Directory.Exists(metadata)) Directory.Delete(metadata, true);
        return directory;
    }

    internal static async Task<string> Extract(byte[] data, string directory, int? verifiedOffset = null)
    {
        int offset = verifiedOffset ?? ArchiveOffset(data, false);
        using var zip = new ZipArchive(new MemoryStream(data, offset, data.Length - offset, false));
        if (zip.Entries.Count > 5000) throw new InvalidDataException("Too many entries");
        Directory.CreateDirectory(directory);
        if (Directory.EnumerateFileSystemEntries(directory).Any()) throw new IOException("Expected empty staging directory");
        long remaining = 100 * 1024 * 1024;
        var buffer = new byte[81920];
        string? root = null;
        foreach (var entry in zip.Entries)
        {
            var name = entry.FullName;
            bool folder = name.EndsWith('/');
            if ((folder ? name[..^1] : name).Split('/').Any(Update.UnsafePart) ||
                ((entry.ExternalAttributes >> 16) & 0xf000) == 0xa000 ||
                (entry.ExternalAttributes & (int)FileAttributes.ReparsePoint) != 0 ||
                entry.Length > remaining || folder && entry.Length != 0)
                throw new InvalidDataException("Unsafe ZIP entry");
            if (folder) continue;
            remaining -= entry.Length;
            var file = Path.Combine(directory, name);
            var parent = Path.GetDirectoryName(file)!;
            Directory.CreateDirectory(parent);
            using var input = entry.Open();
            using var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, true);
            await Update.Copy(input, output, entry.Length, buffer, CancellationToken.None);
            if (entry.Name == "manifest.json" && (root == null || parent.Length < root.Length)) root = parent;
        }
        return root ?? throw new InvalidDataException("Missing manifest.json");
    }

    // Extension workers cannot be scripted from WebView2. Load the tab helper before the original worker.
    // The wrapper stays in the same folder because importScripts resolves relative to the worker.
    public static void AddTabHelper(string directory, string script)
    {
        const string helper = "timelinedeck-tab.js", wrapper = "timelinedeck-worker.js";
        File.WriteAllText(Path.Combine(directory, helper), script);
        var file = Path.Combine(directory, "manifest.json");
        var manifest = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
        if (manifest["background"] is not JsonObject background || (string?)background["service_worker"] is not string worker) return;
        var parts = worker.Split('/').Where(part => part is not ("" or ".")).ToArray();
        if (parts.Length == 0 || parts.Any(Update.UnsafePart)) throw new InvalidDataException("Invalid extension worker");
        if (parts[^1] == wrapper) return;
        string Url(IEnumerable<string> path) => JsonValue.Create("/" + string.Join('/', path.Select(Uri.EscapeDataString))).ToJsonString();
        var scripts = new[] { Url([helper]), Url(parts) };
        var code = (string?)background["type"] == "module"
            ? string.Concat(scripts.Select(url => $"import {url}\n"))
            : $"importScripts({string.Join(", ", scripts)})\n";
        parts[^1] = wrapper;
        File.WriteAllText(Path.Combine([directory, .. parts]), code);
        background["service_worker"] = string.Join('/', parts);
        File.WriteAllText(file, manifest.ToJsonString());
    }
}
