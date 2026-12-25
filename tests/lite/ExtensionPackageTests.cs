using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class ExtensionPackageTests : IDisposable
{
    readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("air-package-");
    public void Dispose() => folder.Delete(true);

    static byte[] Zip(params string[] names)
    {
        using var stream = new MemoryStream();
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, true))
        foreach (var name in names)
        {
            using var file = zip.CreateEntry(name).Open();
            file.Write("{}"u8);
        }
        return stream.ToArray();
    }

    [Fact]
    public async Task GithubChoosesOnlyReleasePackagesFromTheRequestedRepository()
    {
        var release = """
            {"assets":[
                {"name":"other.zip","browser_download_url":"https://github.com/a/other/releases/download/v1/other.zip"},
                {"name":"notes.md","browser_download_url":"https://github.com/a/b/releases/download/v1/notes.md"},
                {"name":"one.zip","browser_download_url":"https://github.com/a/b/releases/download/v1/one.zip"},
                {"name":"two.crx","browser_download_url":"https://github.com/a/b/releases/download/v1/two.crx"}
            ]}
            """u8.ToArray();
        var url = await ExtensionPackage.SelectAsset("a/b", release, names =>
        {
            Assert.Equal(["one.zip", "two.crx"], names);
            return Task.FromResult(1);
        });
        Assert.Equal("https://github.com/a/b/releases/download/v1/two.crx", url);
        await Assert.ThrowsAsync<InvalidDataException>(() => ExtensionPackage.SelectAsset("a/b", release, null));
        await Assert.ThrowsAsync<OperationCanceledException>(() => ExtensionPackage.SelectAsset("a/b", release, _ => Task.FromResult(-1)));
    }

    [Theory]
    [InlineData("../escape")]
    [InlineData("CON.js")]
    [InlineData("a/../b")]
    [InlineData("file:stream")]
    [InlineData(@"a\b")]
    public async Task RejectsUnsafePaths(string name)
    {
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            ExtensionPackage.Extract(Zip(name, "manifest.json"), folder.FullName));
        Assert.Empty(folder.GetFileSystemInfos());
    }

    [Fact]
    public async Task GithubCrxCanWrapTheExtensionInAFolder()
    {
        var zip = Zip("app/sub/manifest.json", "app/manifest.json", "app/main.js");
        byte[] crx = [.. "Cr24"u8, .. BitConverter.GetBytes(2), .. new byte[8], .. zip];
        var root = await ExtensionPackage.Extract(crx, folder.FullName);
        Assert.Equal(Path.Combine(folder.FullName, "app"), root);
        Assert.True(File.Exists(Path.Combine(root, "main.js")));
    }

    static byte[] Field(int number, byte[] value)
    {
        using var bytes = new MemoryStream();
        using var writer = new BinaryWriter(bytes);
        writer.Write7BitEncodedInt(number * 8 + 2);
        writer.Write7BitEncodedInt(value.Length);
        writer.Write(value);
        return bytes.ToArray();
    }

    [Fact]
    public async Task StoreRequiresBothSignaturesAndPreservesDeveloperIdentity()
    {
        using var developer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var store = RSA.Create(2048);
        var key = developer.ExportSubjectPublicKeyInfo();
        var publisher = store.ExportSubjectPublicKeyInfo();
        var pin = Convert.ToHexStringLower(SHA256.HashData(publisher));
        var raw = SHA256.HashData(key)[..16];
        var id = string.Concat(Convert.ToHexString(raw).Select(c => "abcdefghijklmnop"[Convert.ToInt32(c.ToString(), 16)]));
        var signed = Field(1, raw);
        var zip = Zip("manifest.json", "_metadata/verified_contents.json");
        byte[] message = [.. "CRX3 SignedData\0"u8, .. BitConverter.GetBytes(signed.Length), .. signed, .. zip];
        var rsa = store.SignData(message, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var ec = developer.SignData(message, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        byte[] header = [.. Field(2, [.. Field(1, publisher), .. Field(2, rsa)]),
            .. Field(3, [.. Field(1, key), .. Field(2, ec)]), .. Field(10000, signed)];
        byte[] crx = [.. "Cr24"u8, .. BitConverter.GetBytes(3), .. BitConverter.GetBytes(header.Length), .. header, .. zip];
        Task<string> Install(string hash) => ExtensionPackage.UnpackStore(crx, id, folder.FullName, hash);
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(new string('0', 64)));
        crx[^1] ^= 1;
        await Assert.ThrowsAsync<InvalidDataException>(() => Install(pin));
        Assert.Empty(folder.GetFileSystemInfos());
        crx[^1] ^= 1;
        var root = await Install(pin);
        var manifest = JsonNode.Parse(File.ReadAllText(Path.Combine(root, "manifest.json")))!;
        Assert.Equal(Convert.ToBase64String(key), manifest["key"]!.GetValue<string>());
        Assert.False(Directory.Exists(Path.Combine(root, "_metadata")));
    }

    [Theory]
    [InlineData("classic", "importScripts(\"/timelinedeck-tab.js\", \"/js/my%20worker.js\")\n")]
    [InlineData("module", "import \"/timelinedeck-tab.js\"\nimport \"/js/my%20worker.js\"\n")]
    public void TabHelperLoadsBeforeTheOriginalWorker(string type, string expected)
    {
        var manifest = Path.Combine(folder.FullName, "manifest.json");
        Directory.CreateDirectory(Path.Combine(folder.FullName, "js"));
        File.WriteAllText(manifest,
            $$$"""{"permissions":["activeTab"],"background":{"service_worker":"./js/my worker.js","type":"{{{type}}}"}}""");
        ExtensionPackage.AddTabHelper(folder.FullName, "old");
        ExtensionPackage.AddTabHelper(folder.FullName, "new");

        Assert.Equal("new", File.ReadAllText(Path.Combine(folder.FullName, "timelinedeck-tab.js")));
        Assert.Equal(expected, File.ReadAllText(Path.Combine(folder.FullName, "js", "timelinedeck-worker.js")));
        var updated = JsonNode.Parse(File.ReadAllText(manifest))!;
        Assert.Equal("js/timelinedeck-worker.js", (string?)updated["background"]!["service_worker"]);
        Assert.Equal("[\"activeTab\"]", updated["permissions"]!.ToJsonString());
    }

    [Fact]
    public void TabHelperRejectsAWorkerOutsideTheExtension()
    {
        File.WriteAllText(Path.Combine(folder.FullName, "manifest.json"), """{"background":{"service_worker":"../worker.js"}}""");
        Assert.Throws<InvalidDataException>(() => ExtensionPackage.AddTabHelper(folder.FullName, ""));
    }
}
