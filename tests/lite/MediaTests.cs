using System.Text.Json.Nodes;
using Xunit;

namespace TimelineDeck.Lite;

public class MediaTests : IDisposable
{
    readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("lite-media-");
    public void Dispose() => folder.Delete(true);

    MediaTransfer Receiver(int idleMs = 30000) =>
        new((_, _, _) => Task.FromResult("ok"), (_, _, _) => Task.FromResult("ok"), idleMs, folder.FullName);

    static Task<JsonNode> Begin(MediaTransfer r, int size) =>
        r.Receive("media.begin", new() { ["format"] = "png", ["size"] = size });

    static Task<JsonNode> Chunk(MediaTransfer r, string id, int offset, string data) =>
        r.Receive("media.chunk", new() { ["id"] = id, ["offset"] = offset, ["data"] = data });

    [Fact]
    public void MediaRequestsAreBoundToTheCurrentGuestHandshake()
    {
        var doc = new Bridge("guest");
        var first = Guid.NewGuid() + "/";
        var second = Guid.NewGuid() + "/";
        var hello = new JsonObject { ["role"] = "guest" };
        Assert.False(doc.Accept(first + 1, "hello", new() { ["role"] = "deck" }, ""));
        Assert.True(doc.Accept(first + 1, "hello", hello, ""));
        Assert.True(doc.Accept(first + 2, "media.begin", new(), ""));
        Assert.False(doc.Accept(second + 3, "media.chunk", new(), ""));
        Assert.False(doc.Accept(first + 2, "media.begin", new(), ""));
        doc.Reset();
        Assert.True(doc.Accept(second + 1, "hello", hello, ""));
        Assert.False(doc.Accept(first + 3, "media.commit", new(), ""));
    }

    [Theory]
    [InlineData("image", "https://pbs.twimg.com/media/photo", "ok")]
    [InlineData("mp4", "https://video.twimg.com/clip", "ok")]
    [InlineData("image", "https://video.twimg.com/clip", "error")]
    [InlineData("mp4", "https://pbs.twimg.com/media/photo", "error")]
    [InlineData("png", "https://pbs.twimg.com/media/photo", "error")]
    [InlineData("image", "http://pbs.twimg.com/", "error")]
    [InlineData("image", "https://pbs.twimg.com:444/", "error")]
    [InlineData("image", "https://me@pbs.twimg.com/", "error")]
    [InlineData("image", "https://pbs.twimg.com.example.org/", "error")]
    public async Task OnlyTrustedUrlsReachDownloader(string format, string url, string expected)
    {
        var result = await Receiver().Receive("media.url", new() { ["format"] = format, ["url"] = url });
        Assert.Equal(expected, result.GetValue<string>());
    }

    [Fact]
    public async Task TransferBelongsToOneDocumentAndRejectsInvalidSizeOrderAndEncoding()
    {
        var owner = Receiver();
        foreach (int size in new[] { -1, 0, MediaTransfer.MaxBytes + 1 })
            Assert.Equal("error", (await Begin(owner, size)).ToString());
        var id = (await Begin(owner, MediaTransfer.MaxBytes))["id"]!.ToString();
        Assert.Equal("error", (await Begin(owner, 2)).ToString());
        Assert.Equal("error", (await Chunk(Receiver(), id, 0, "AA==")).ToString());
        Assert.Equal("error", (await Chunk(owner, "foreign", 0, "AA==")).ToString());
        Assert.Equal(1, (await Chunk(owner, id, 0, "AA==")).GetValue<int>());
        Assert.Equal("error", (await Chunk(owner, id, 0, "AA==")).ToString());
        Assert.Empty(folder.GetFiles());
        foreach (var bad in new[] { "AB==", "AA== ", "AAAA", "", new string('A', 65540) })
        {
            var next = (await Begin(owner, 1))["id"]!.ToString();
            Assert.Equal("error", (await Chunk(owner, next, 0, bad)).ToString());
            Assert.Empty(folder.GetFiles());
        }
        var incomplete = (await Begin(owner, 2))["id"]!.ToString();
        await Chunk(owner, incomplete, 0, "AA==");
        Assert.Equal("error", (await owner.Receive("media.commit", new() { ["id"] = incomplete })).ToString());
        Assert.Empty(folder.GetFiles());
    }

    [Fact]
    public async Task CancelThenSaveConsumesOnlyCompleteClosedFiles()
    {
        var bytes = new byte[MediaTransfer.ChunkBytes + 1];
        Random.Shared.NextBytes(bytes);
        var copies = new List<byte[]>();
        var receiver = new MediaTransfer((_, _, _) => Task.FromResult("error"), async (path, format, token) =>
        {
            copies.Add(await File.ReadAllBytesAsync(path, token));
            return format != "png" ? "error" : copies.Count == 1 ? "cancel" : "ok";
        }, tempFolder: folder.FullName);
        foreach (var expected in new[] { "cancel", "ok" })
        {
            var start = await Begin(receiver, bytes.Length);
            var id = start["id"]!.ToString();
            var limit = start["chunkBytes"]!.GetValue<int>();
            Assert.Equal(49152, limit);
            var first = Chunk(receiver, id, 0, Convert.ToBase64String(bytes, 0, limit));
            var last = Chunk(receiver, id, limit, Convert.ToBase64String(bytes, limit, 1));
            Assert.Equal(limit, (await first).GetValue<int>());
            Assert.Equal(bytes.Length, (await last).GetValue<int>());
            Assert.Equal(expected, (await receiver.Receive("media.commit", new() { ["id"] = id })).ToString());
            Assert.Equal(bytes, copies.Last());
            Assert.Empty(folder.GetFiles());
        }
    }

    [Fact]
    public async Task NavigationCancelsDownloadAndRejectsQueuedBegin()
    {
        var receiver = new MediaTransfer(async (_, _, token) =>
        {
            await Task.Delay(TimeSpan.FromSeconds(5), token);
            return "ok";
        }, (_, _, _) => Task.FromResult("ok"), tempFolder: folder.FullName);
        var download = receiver.Receive("media.url", new() { ["url"] = "https://video.twimg.com/a", ["format"] = "mp4" });
        var pending = Begin(receiver, 32);
        await receiver.Close().WaitAsync(TimeSpan.FromSeconds(2));
        Assert.Equal("error", (await download).ToString());
        Assert.Equal("error", (await pending).ToString());
        Assert.Empty(folder.GetFiles());
    }

    [Fact]
    public async Task AbortNavigationAndTimeoutDeleteUnfinishedTransfers()
    {
        var receiver = Receiver();
        var id = (await Begin(receiver, 16))["id"]!.ToString();
        Assert.Single(folder.GetFiles());
        Assert.Equal("cancel", (await receiver.Receive("media.abort", new() { ["id"] = id })).ToString());
        Assert.Empty(folder.GetFiles());
        await Begin(receiver, 16);
        await receiver.Close();
        Assert.Empty(folder.GetFiles());
        Assert.Equal("error", (await Begin(receiver, 16)).ToString());
        var idle = Receiver(50);
        await Begin(idle, 16);
        for (int i = 0; i < 100 && folder.GetFiles().Length > 0; i++) await Task.Delay(20);
        Assert.Empty(folder.GetFiles());
        await idle.Close();
    }
}
