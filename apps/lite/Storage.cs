using System.Text;
using System.Text.Json.Nodes;

namespace TimelineDeck.Lite;

sealed class Storage(string file)
{
    const int Limit = 16 * 1024 * 1024;
    static readonly UTF8Encoding Utf8 = new(false, true);
    (string Id, JsonObject State)? pending;

    public void Reset() => pending = null;

    public string Select(JsonObject state)
    {
        var id = Guid.NewGuid().ToString();
        pending = (id, state.DeepClone().AsObject());
        return id;
    }

    public JsonObject? Candidate(string id) => pending is { } choice && choice.Id == id ? choice.State : null;

    public static string Read(string path)
    {
        using var stream = File.OpenRead(path);
        var length = stream.Length;
        if (length > Limit) throw new InvalidDataException("Settings exceed 16 MiB");
        var bytes = new byte[(int)length];
        stream.ReadExactly(bytes);
        var offset = bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble) ? 3 : 0;
        return Utf8.GetString(bytes, offset, bytes.Length - offset);
    }

    static string BackupName(string path) => Path.GetFullPath(path) + "." + Guid.NewGuid() + ".bak";

    public string Quarantine()
    {
        var backup = BackupName(file);
        File.Move(file, backup);
        return backup;
    }

    public static string? Write(string path, string json, bool backup = false)
    {
        if (Utf8.GetByteCount(json) > Limit) throw new IOException("Settings exceed 16 MiB");
        var target = Path.GetFullPath(path);
        var dir = Path.GetDirectoryName(target)!;
        Directory.CreateDirectory(dir);
        var temp = Path.Combine(dir, Guid.NewGuid() + ".tmp");
        var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        try
        {
            using (stream)
            {
                stream.Write(Utf8.GetBytes(json));
                stream.Flush(true);
            }
            if (backup && File.Exists(target))
            {
                var previous = BackupName(target);
                File.Replace(temp, target, previous);
                return previous;
            }
            File.Move(temp, target, overwrite: !backup);
            return null;
        }
        finally { File.Delete(temp); }
    }
}
