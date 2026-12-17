using System.Text.Json;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Logging;

namespace Emby.Wrapped;

internal sealed record Schedule(int Year, DateTimeOffset PublishAt);

internal sealed class Publication
{
    internal static readonly SemaphoreSlim Writer = new(1, 1);
    private readonly string path;
    private readonly Archive archive;
    private readonly Packages packages;

    internal Publication(string root, Archive archive, Packages packages)
    {
        path = Path.Combine(root, "schedule.json");
        this.archive = archive;
        this.packages = packages;
    }

    internal Schedule? Pending() => File.Exists(path)
        ? JsonSerializer.Deserialize<Schedule>(File.ReadAllBytes(path), Storage.Json)
        : null;

    internal int LatestYear(int currentYear) => archive.Years(true).Concat(archive.Years(false))
        .Where(y => y >= 2000 && y <= currentYear).DefaultIfEmpty(currentYear).Max();

    internal void Save(int year, DateTimeOffset at, DateTimeOffset now)
    {
        if (year != LatestYear(now.LocalDateTime.Year) || !archive.Years(true).Contains(year))
            throw new InvalidDataException("请先生成最新年份的草稿，再刷新设置");
        if (at <= now) throw new InvalidDataException("请选择将来的发布时间");
        Storage.Replace(path, JsonSerializer.SerializeToUtf8Bytes(new Schedule(year, at.ToUniversalTime()), Storage.Json));
    }

    internal void Cancel() => File.Delete(path);

    internal void Publish(int year)
    {
        var scheduled = Pending()?.Year == year;
        packages.Load(year);
        archive.Publish(year);
        if (scheduled) Cancel();
    }

    internal void PublishDue(DateTimeOffset now)
    {
        if (!Writer.Wait(0)) return;
        try
        {
            var plan = Pending();
            if (plan == null || plan.PublishAt > now) return;
            // A restart between the archive rename and schedule cleanup must not republish.
            if (!archive.Years(true).Contains(plan.Year)) Cancel();
            else Publish(plan.Year);
        }
        finally { Writer.Release(); }
    }
}

public sealed class PublicationTimer : IServerEntryPoint, IDisposable
{
    private readonly Publication publication;
    private readonly ILogger logger;
    private Timer? timer;

    public PublicationTimer(IApplicationPaths paths, ILogManager logs)
    {
        var root = Path.Combine(paths.DataPath, "emby-wrapped");
        publication = new Publication(root, new Archive(root), new Packages(root, Storage.Resource("public.pem")));
        logger = logs.GetLogger("Emby Wrapped");
    }

    public void Run()
    {
        timer = new Timer(_ =>
        {
            try { publication.PublishDue(DateTimeOffset.UtcNow); }
            catch (Exception e) { logger.ErrorException("年度报告定时发布失败，将自动重试", e); }
        }, null, TimeSpan.Zero, TimeSpan.FromSeconds(15));
    }

    public void Dispose() => timer?.Dispose();
}
