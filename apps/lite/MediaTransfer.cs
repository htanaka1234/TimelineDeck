using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

// One receiver per authorized document. Navigation cancels both pending requests
// and the active host operation before disposing its temporary file.
sealed class MediaTransfer(
    Func<Uri, string, CancellationToken, Task<string>> download,
    Func<string, string, CancellationToken, Task<string>> save,
    int idleMs = 30000,
    string? tempFolder = null)
{
    public const int MaxBytes = 128 * 1024 * 1024;
    public const int ChunkBytes = 48 * 1024;
    public static string ImageExtension(byte first) => first switch { 0x89 => "png", 0xff => "jpg", _ => "webp" };

    sealed record Transfer(string Id, string Format, int Size, FileStream File)
    {
        public readonly byte[] Buffer = new byte[ChunkBytes];
    }

    readonly SemaphoreSlim gate = new(1);
    readonly CancellationTokenSource closed = new();
    Transfer? current;
    CancellationTokenSource? idle;

    void Disarm()
    {
        idle?.Cancel();
        idle?.Dispose();
        idle = null;
    }

    async Task Discard()
    {
        Disarm();
        if (current is not { } transfer) return;
        current = null;
        try { await transfer.File.DisposeAsync(); }
        finally { File.Delete(transfer.File.Name); }
    }

    async Task Expire(CancellationToken token)
    {
        try
        {
            await Task.Delay(idleMs, token).ConfigureAwait(false);
            await gate.WaitAsync(token).ConfigureAwait(false);
            try { if (!token.IsCancellationRequested) await Discard(); }
            finally { gate.Release(); }
        }
        catch (OperationCanceledException) { }
        catch (IOException e) { Console.Error.WriteLine(e.Message); }
    }

    void Arm()
    {
        Disarm();
        idle = new();
        _ = Expire(idle.Token);
    }

    public async Task Close()
    {
        closed.Cancel();
        await gate.WaitAsync();
        try { await Discard(); }
        finally { gate.Release(); }
    }

    public async Task<JsonNode> Receive(string method, JsonObject parameters)
    {
        await gate.WaitAsync();
        try
        {
            if (closed.IsCancellationRequested) return "error";
            var result = await Handle(method, parameters);
            return closed.IsCancellationRequested ? "error" : result;
        }
        catch (Exception)
        {
            await Discard();
            return "error";
        }
        finally { gate.Release(); }
    }

    static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    // Convert tolerates whitespace and nonzero padding bits. Only the final
    // quartet needs re-encoding once the exact encoded length is known.
    static bool Decode(string data, byte[] buffer, out int count)
    {
        count = 0;
        if (data.Length is 0 or > ChunkBytes / 3 * 4 ||
            !Convert.TryFromBase64String(data, buffer, out count) || count == 0 ||
            data.Length != (count + 2) / 3 * 4) return false;
        int tail = count % 3;
        if (tail == 0) return true;
        Span<char> chars = stackalloc char[4];
        return Convert.TryToBase64Chars(buffer.AsSpan(count - tail, tail), chars, out _) &&
            data.AsSpan(data.Length - 4).SequenceEqual(chars);
    }

    async Task<JsonNode> Handle(string method, JsonObject p)
    {
        var format = Text(p["format"]);
        if (method == "media.url")
        {
            if (current != null || format is not ("image" or "mp4") ||
                !Uri.TryCreate(Text(p["url"]), UriKind.Absolute, out var url) ||
                url.Scheme != "https" || !url.IsDefaultPort || url.UserInfo.Length != 0 ||
                url.Host != (format == "mp4" ? "video.twimg.com" : "pbs.twimg.com")) return "error";
            return await download(url, format, closed.Token);
        }
        if (method == "media.begin")
        {
            if (current != null || format is not ("png" or "mp4") ||
                p["size"] is not JsonValue n || !n.TryGetValue<int>(out int size) || size is < 1 or > MaxBytes)
                return "error";
            var path = Path.Combine(tempFolder ?? Path.GetTempPath(), $"deck-media-{Guid.NewGuid()}.{format}");
            var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, ChunkBytes, true);
            current = new(Guid.NewGuid().ToString(), format, size, file);
            Arm();
            return new JsonObject { ["id"] = current.Id, ["chunkBytes"] = ChunkBytes };
        }
        if (current is not { } t || Text(p["id"]) != t.Id) return "error";
        Disarm();
        if (method == "media.chunk" && p["offset"] is JsonValue offset &&
            offset.TryGetValue<int>(out var start) && start == t.File.Position &&
            Text(p["data"]) is { } data && Decode(data, t.Buffer, out int count) && start + count <= t.Size)
        {
            await t.File.WriteAsync(t.Buffer.AsMemory(0, count), closed.Token);
            Arm();
            return start + count;
        }
        try
        {
            if (method == "media.commit" && t.File.Position == t.Size)
            {
                await t.File.DisposeAsync();
                closed.Token.ThrowIfCancellationRequested();
                return await save(t.File.Name, t.Format, closed.Token);
            }
            return method == "media.abort" ? "cancel" : "error";
        }
        finally { await Discard(); }
    }
}
