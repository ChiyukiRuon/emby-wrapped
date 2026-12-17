using System.IO.Compression;
using System.Text.Json;

namespace Emby.Wrapped;

internal sealed record Snapshot(int Year, DateTime Created, string TimeZone, bool Complete, Summary Report,
    Totals? Previous = null, Dictionary<string, string>? Covers = null, string Source = "plugin", int Version = 1);

internal sealed class Archive
{
    private readonly string root;

    internal Archive(string directory)
    {
        root = Path.Combine(directory, "reports");
        Directory.CreateDirectory(root);
    }

    private string FilePath(int year, bool draft) => Path.Combine(root, year + (draft ? ".draft" : ".published"));
    internal int[] Years(bool draft) => Directory.EnumerateFiles(root, draft ? "*.draft" : "*.published")
        .Select(f => int.Parse(Path.GetFileNameWithoutExtension(f))).OrderByDescending(y => y).ToArray();

    internal Snapshot Read(int year, bool draft, Guid? viewer, bool withImages = true)
    {
        using var file = File.Open(FilePath(year, draft), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        using var zip = new ZipArchive(file, ZipArchiveMode.Read);
        var entry = viewer.HasValue ? zip.GetEntry(viewer.Value.ToString("N")) ?? zip.GetEntry("empty") : zip.GetEntry("server");
        if (entry == null) throw new InvalidDataException("缺少快照");
        using var stream = entry.Open();
        var snapshot = JsonSerializer.Deserialize<Snapshot>(stream, Storage.Json)!;
        if (snapshot.Year != year || snapshot.Version != 1 || snapshot.Report.Scope != (viewer.HasValue ? "personal" : "server"))
            throw new InvalidDataException("快照版本、年份或视角错误");
        if (!withImages) return snapshot;
        var images = new Dictionary<string, string>();
        foreach (var digest in snapshot.Report.Featured().Select(w => w.Cover).OfType<string>().Distinct())
        {
            using var image = zip.GetEntry(digest)!.Open();
            using var buffer = new MemoryStream();
            image.CopyTo(buffer);
            images[digest] = "data:image/jpeg;base64," + Convert.ToBase64String(buffer.ToArray());
        }
        return snapshot with { Covers = images };
    }

    internal void Publish(int year) => File.Move(FilePath(year, true), FilePath(year, false), true);

    internal async Task Generate(int year, IEnumerable<Play> input, bool complete, string timeZone,
        Func<string, Task<byte[]?>> image, CancellationToken token)
    {
        var plays = input.Where(p => p.Date.Year == year).OrderBy(p => p.Date).ToArray();
        if (plays.Length == 0) throw new InvalidDataException("没有有效播放记录");
        var reports = plays.GroupBy(p => p.User).ToDictionary(g => g.Key.ToString("N"), g => Summary.Calculate(g.ToArray(), false));
        reports["server"] = Summary.Calculate(plays, true);
        reports["empty"] = Summary.Calculate(Array.Empty<Play>(), false);
        Totals? previous = null;
        if (complete && File.Exists(FilePath(year - 1, false)))
        {
            var prior = Read(year - 1, false, null, false);
            if (prior.Complete && prior.TimeZone == timeZone && prior.Version == 1 && prior.Source == "plugin")
                previous = new(prior.Report.Seconds, prior.Report.Users);
        }

        var created = DateTime.UtcNow;
        var path = FilePath(year, true);
        var temp = path + "." + Guid.NewGuid().ToString("N");
        try
        {
            using (var zip = ZipFile.Open(temp, ZipArchiveMode.Create))
            {
                var saved = new HashSet<string>();
                var byId = reports.Values.SelectMany(s => s.Featured()).Where(w => w.MediaId != null).GroupBy(w => w.MediaId!);
                foreach (var batch in byId.Chunk(4))
                {
                    var results = await Task.WhenAll(batch.Select(group => image(group.Key)));
                    for (var i = 0; i < results.Length; i++)
                    {
                        if (results[i] is not byte[] bytes) continue;
                        var digest = Storage.Hash(bytes);
                        foreach (var work in batch[i]) work.Cover = digest;
                        if (!saved.Add(digest)) continue;
                        using var stream = zip.CreateEntry(digest, CompressionLevel.NoCompression).Open();
                        stream.Write(bytes);
                    }
                }
                foreach (var (name, report) in reports)
                {
                    using var stream = zip.CreateEntry(name).Open();
                    JsonSerializer.Serialize(stream, new Snapshot(year, created, timeZone, complete, report,
                        name == "server" ? previous : null), Storage.Json);
                }
            }
            token.ThrowIfCancellationRequested();
            File.Move(temp, path, true);
        }
        finally { File.Delete(temp); }
    }
}
