using System.Drawing;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace TimelineDeck.Lite;

sealed record Placement(Rectangle Bounds, bool Maximized);

sealed record PositionFile(string[] Open, Dictionary<string, Placement> Positions);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, IgnoreReadOnlyProperties = true)]
[JsonSerializable(typeof(PositionFile))]
partial class PositionJson : JsonSerializerContext;

sealed class Positions(string folder)
{
    readonly string file = Path.Combine(folder, "positions.json");
    readonly Dictionary<string, Placement> saved = [];

    public Placement? Get(string deck) => saved.GetValueOrDefault(deck);

    public void Set(string deck, Rectangle bounds, bool maximized)
    {
        if (bounds.Width > 0 && bounds.Height > 0 && bounds.Right > bounds.X && bounds.Bottom > bounds.Y)
            saved[deck] = new(bounds, maximized);
    }

    public string[] Restore(IEnumerable<string> decks, string active)
    {
        saved.Clear();
        try
        {
            var data = JsonSerializer.Deserialize(File.ReadAllBytes(file), PositionJson.Default.PositionFile);
            if (data is { Open: not null, Positions: not null })
            {
                var ids = decks.ToHashSet();
                foreach (var (id, value) in data.Positions)
                    if (ids.Contains(id) && value != null) Set(id, value.Bounds, value.Maximized);
                var open = data.Open.Intersect(ids).ToArray();
                if (open.Length > 0) return open;
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { }
        return [active];
    }

    public void Save(IEnumerable<string> open, IEnumerable<string> decks)
    {
        var ids = decks.ToHashSet();
        var visible = open.Intersect(ids).ToArray();
        // Closing the last window must not erase the last session.
        if (visible.Length == 0) return;
        foreach (var id in saved.Keys.Where(id => !ids.Contains(id)).ToArray()) saved.Remove(id);
        try
        {
            Directory.CreateDirectory(folder);
            var bytes = JsonSerializer.SerializeToUtf8Bytes(new(visible, saved), PositionJson.Default.PositionFile);
            File.WriteAllBytes(file + ".tmp", bytes);
            File.Move(file + ".tmp", file, true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Console.Error.WriteLine($"Could not save window positions: {e.Message}");
        }
    }

    // Between adjacent monitor edges the set of available vertical intervals is constant.
    static bool Covered(Rectangle box, Rectangle[] areas)
    {
        if (box.Right <= box.Left || box.Bottom <= box.Top) return false;
        for (int x = box.Left; x < box.Right;)
        {
            int next = box.Right, bottom = box.Top;
            foreach (var area in areas)
            {
                if (area.Left > x) next = Math.Min(next, area.Left);
                else if (area.Right > x)
                {
                    next = Math.Min(next, area.Right);
                    if (area.Top <= bottom) bottom = Math.Max(bottom, area.Bottom);
                }
            }
            if (bottom < box.Bottom) return false;
            x = next;
        }
        return true;
    }

    static double Distance(Point a, Point b) =>
        Math.Pow((double)a.X - b.X, 2) + Math.Pow((double)a.Y - b.Y, 2);

    public static Rectangle Fit(Rectangle bounds, Rectangle[] areas, int minWidth = 1, int minHeight = 1)
    {
        bounds.Width = Math.Max(bounds.Width, minWidth);
        bounds.Height = Math.Max(bounds.Height, minHeight);
        if (areas.Length == 0 || areas.Any(a => a.Contains(bounds))) return bounds;
        var candidates = new List<Rectangle>();
        foreach (var area in areas)
        {
            int w = Math.Min(bounds.Width, area.Width), h = Math.Min(bounds.Height, area.Height);
            candidates.Add(new(Math.Clamp(bounds.X, area.Left, area.Right - w),
                Math.Clamp(bounds.Y, area.Top, area.Bottom - h), w, h));
        }
        if (areas.Length > 1)
        {
            areas = areas.OrderBy(a => a.Top).ToArray();
            var xs = areas.SelectMany(a => new[] { a.Left, a.Right - bounds.Width }).Append(bounds.X).Distinct();
            var ys = areas.SelectMany(a => new[] { a.Top, a.Bottom - bounds.Height }).Append(bounds.Y).Distinct().ToArray();
            foreach (var x in xs)
                foreach (var y in ys)
                {
                    var moved = new Rectangle(x, y, bounds.Width, bounds.Height);
                    if (Covered(moved, areas)) candidates.Add(moved);
                }
        }
        static long Area(Rectangle r) => (long)r.Width * r.Height;
        return candidates.OrderByDescending(b => Area(Rectangle.Intersect(bounds, b)))
            .ThenByDescending(Area)
            .ThenBy(b => Distance(b.Location, bounds.Location)).First();
    }

    public static Rectangle Preview(Point cursor, Size size, Rectangle[] areas)
    {
        var box = new Rectangle(cursor, size);
        if (areas.Length == 0) return box;
        var nearest = areas.MinBy(a => Distance(cursor, new(
            Math.Clamp(cursor.X, a.Left, a.Right - 1), Math.Clamp(cursor.Y, a.Top, a.Bottom - 1))));
        return Fit(box, [nearest]);
    }
}
