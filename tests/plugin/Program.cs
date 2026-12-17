using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Emby.Wrapped;
using MediaBrowser.Controller.Net;

static void Check(bool ok)
{
    if (!ok) throw new Exception("Assertion failed");
}

static void Reject(Action action)
{
    try { action(); }
    catch (InvalidDataException) { return; }
    throw new Exception("Invalid input was accepted");
}

var root = Directory.CreateTempSubdirectory("wrapped-test-").FullName;
try
{
    foreach (var dto in new[] { typeof(WrappedIndex), typeof(PersonalPage), typeof(ServerPage),
        typeof(WrappedCatalog), typeof(WrappedPack), typeof(WrappedReport), typeof(WrappedManage), typeof(WrappedSchedule),
        typeof(WrappedBannerScript), typeof(WrappedBanner), typeof(WrappedBannerSettings) })
    {
        var auth = dto.GetCustomAttributes(typeof(AuthenticatedAttribute), false).Cast<AuthenticatedAttribute>().Single();
        var pageOnly = dto == typeof(WrappedIndex) || dto == typeof(PersonalPage) || dto == typeof(ServerPage);
        Check(auth.AllowNullThrowIfInvalid == (pageOnly || dto == typeof(WrappedBannerScript)));
        if (dto == typeof(WrappedManage) || dto == typeof(WrappedSchedule) || dto == typeof(WrappedBannerSettings))
            Check(auth.Roles == "admin");
    }
    Console.WriteLine("Anonymous HTML entry points and protected plugin API attributes passed");

    var pages = new Plugin().GetPages().ToArray();
    var main = pages.Single(page => page.IsMainConfigPage);
    Check(main == pages.Single(page => page.EnableInMainMenu));
    Check(main.Name == "EmbyWrappedAdmin");
    Check(pages.Single(page => page.Name == "EmbyWrapped").EmbeddedResourcePath == main.EmbeddedResourcePath);
    var settings = Storage.Resource(main.EmbeddedResourcePath);
    var controller = pages.Single(page => settings.Contains("__plugin/" + page.Name + "\""));
    Check(controller.Name == "EmbyWrappedAdminJs");
    Check(Storage.Resource(controller.EmbeddedResourcePath).Contains("data-generate"));
    foreach (var field in new[] { "data-year", "data-install", "data-generate", "data-publish", "data-schedule",
        "data-banner-enabled", "data-banner-days" })
        Check(settings.Contains(field));
    Console.WriteLine("Plugin card, menu, legacy settings link and embedded settings controller passed");

    var index = Path.Combine(root, "index.html");
    var original = "<head><script defer src=\"../sso/assets/entry.js\"></script></HEAD><body>Emby</body>";
    File.WriteAllText(index, original);
    HomeEntry.Install(index);
    HomeEntry.Install(index);
    Check(File.ReadAllText(index) == original.Replace("</HEAD>", "<script defer src=\"../emby/Wrapped/banner.js\"></script>\n</HEAD>"));
    Check(Storage.Resource("banner.js").Contains("Wrapped/banner"));
    File.WriteAllText(index, "invalid");
    Reject(() => HomeEntry.Install(index));
    Check(File.ReadAllText(index) == "invalid");

    var releases = new Packages(root, Storage.Resource("public.pem"));
    foreach (var year in new[] { 2024, 2025, 2026 })
    {
        var zip = File.ReadAllBytes($"artifacts/emby-wrapped-{year}-1.0.0.zip");
        using var github = new HttpClient(new MockHttp(request =>
        {
            Check(!request.Headers.Contains("X-Emby-Token"));
            Check(request.RequestUri!.AbsoluteUri ==
                $"https://github.com/test/reports/releases/download/report-{year}-v1.0.0/emby-wrapped-{year}-1.0.0.zip");
            return new HttpResponseMessage { Content = new ByteArrayContent(zip) };
        }));
        var downloaded = await Packages.Download("test/reports", year, "1.0.0", default, github);
        releases.Install(year, downloaded, "1.0.0");
        Reject(() => releases.Install(year - 1, downloaded));
        Reject(() => releases.Install(year, downloaded, "2.0.0"));
        Reject(() => releases.Activate(year, "../1.0.0"));
        Check(releases.Load(year).Contains("年度观影报告"));
    }
    Check(releases.List().Count(item => item.Active) == 3);

    using var rsa = RSA.Create(2048);
    var packages = new Packages(root, rsa.ExportSubjectPublicKeyInfoPem());
    byte[] Make(string version, int api = 1, bool tamper = false, bool extra = false, bool unsigned = false)
    {
        using var output = new MemoryStream();
        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, true))
        {
            void Entry(string name, byte[] data)
            {
                using var stream = zip.CreateEntry(name).Open();
                stream.Write(data);
            }
            var html = Encoding.UTF8.GetBytes(version);
            var manifest = JsonSerializer.SerializeToUtf8Bytes(new Manifest(2026, version, api, 1,
                new[] { "personal", "server" }, "index.html", Storage.Hash(html)), Storage.Json);
            Entry("manifest.json", manifest);
            Entry("manifest.sig", unsigned ? new byte[256] : rsa.SignData(manifest, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1));
            Entry("index.html", tamper ? new byte[] { 1 } : html);
            if (extra) Entry("../bad", html);
        }
        return output.ToArray();
    }
    packages.Install(2026, Make("1.1.0"));
    packages.Install(2026, Make("1.2.0"));
    Reject(() => packages.Install(2026, Make("1.3.0", api: 2)));
    Reject(() => packages.Install(2026, Make("1.3.0", unsigned: true)));
    Reject(() => packages.Install(2026, Make("1.3.0", tamper: true)));
    Reject(() => packages.Install(2026, Make("1.3.0", extra: true)));
    Check(packages.Load(2026) == "1.2.0");
    packages.Activate(2026, "1.1.0");
    Check(packages.Load(2026) == "1.1.0");
    Console.WriteLine("Release download, signature, compatibility, rollback passed");

    var id = Guid.NewGuid();
    var other = Guid.NewGuid();
    var viewer = new Viewer(id, "tester", false);
    var query = new WrappedReport { Scope = "personal", State = "published" };
    Check(viewer.CanRead(query));
    query.State = "draft";
    Check(!viewer.CanRead(query));
    query.Scope = "server";
    Check(!viewer.CanRead(query) && (viewer with { Admin = true }).CanRead(query));
    query.State = "published";
    Check(!viewer.CanRead(query));

    var page = new
    {
        colums = "DateCreated,UserId,ItemId,ItemType,ItemName,PlaybackMethod,ClientName,PlayDuration".Split(','),
        results = new[]
        {
            new[] { "2026-01-01 12:00:00.3300000", id.ToString(), "11", "Movie", "星河", "DirectPlay", "Web", "100" },
            new[] { "2026-01-02 12:00:00", other.ToString("N"), "12", "Movie", "星河", "DirectStream", "Web", "100" },
            new[] { "2025-12-31T16:05:00Z", id.ToString("N"), "15", "Episode", "回家 - S01E01", "Transcode", "TV", "70" },
            new[] { "2026-01-01 12:00:00", other.ToString(), "13", "Movie", "私有片单", "Other", "TV", "200" },
            new[] { "2026-01-01 12:00:00", id.ToString(), "11", "Movie", "星河", "DirectPlay", "Web", "0" }
        }
    };
    using var local = new HttpClient(new MockHttp(request =>
    {
        Check(request.RequestUri!.Host == "127.0.0.1" && request.Headers.GetValues("X-Emby-Token").Single() == "fake");
        object data = request.RequestUri.AbsolutePath.EndsWith("submit_custom_query") ? page :
            request.RequestUri.Query.Contains("Ids=") ? new { Items = new[] { new { Id = "15", Type = "Episode", SeriesId = "16" } } } :
            new { Items = new object[] {
                new { Id = "11", Name = "星河", Type = "Movie", ProviderIds = new { Tmdb = "50" } },
                new { Id = "12", Name = "星河", Type = "Movie", ProviderIds = new { Tmdb = "50" }, ImageTags = new { Primary = "tag" } },
                new { Id = "13", Name = "私有片单", Type = "Movie" },
                new { Id = "16", Name = "回家", Type = "Series" }
            }, TotalRecordCount = 4 };
        return new HttpResponseMessage { Content = new StringContent(JsonSerializer.Serialize(data)) };
    }));
    var source = new Playback(8096, "fake", default, local);
    var plays = await source.Read(2026, TimeZoneInfo.FindSystemTimeZoneById("Asia/Shanghai"));
    Check(plays.Count == 4);
    await source.Resolve(plays);
    Check(plays.First().MediaId == "12");
    var archive = new Archive(root);
    Task<byte[]?> Image(string mediaId) => Task.FromResult<byte[]?>(Encoding.ASCII.GetBytes(mediaId));
    var movies = Enumerable.Range(1, 24).Select(i => new Play(new DateTime(2026, 1, 1), id, i.ToString(),
        true, "电影" + i, 1000 - i, "DirectPlay", "Web", null) { MediaId = i.ToString() });
    await archive.Generate(2026, movies, false, "UTC", Image, default);
    var wall = archive.Read(2026, true, id);
    Check(wall.Report.Movies.Duration.Length == 5 && wall.Report.Background?.Length == 12);
    Check(wall.Covers!.Count == 17 && wall.Covers.ContainsKey(Storage.Hash(Encoding.ASCII.GetBytes("17"))));
    await archive.Generate(2026, plays, true, "Asia/Shanghai", Image, default);
    Check(archive.Years(false).Length == 0);
    var server = archive.Read(2026, true, null);
    Check(server.Report.Seconds == 470 && server.Report.Users == 2 && server.Report.Longest == 2);
    Check(server.Report.TranscodeRate == 1.0 / 3 && server.Report.Movies.Audience[0].Audience == 2);
    Check(server.Report.Series.Duration[0].Title == "回家" && server.Report.Inferred == 0);
    archive.Publish(2026);
    Check(archive.Years(true).Length == 0);
    var personal = archive.Read(2026, false, id);
    Check(personal.Report.Seconds == 170 && personal.Covers!.Count == 2);
    Check(!personal.Covers!.ContainsKey(Storage.Hash(Encoding.ASCII.GetBytes("13"))));
    Check(archive.Read(2026, false, Guid.NewGuid()).Report.Plays == 0);
    await archive.Generate(2026, plays.Take(1), false, "UTC", Image, default);
    Check(archive.Read(2026, false, null).Report.Seconds == 470);
    Check(archive.Read(2026, true, null).Report.Seconds == 100);
    await archive.Generate(2027, plays.Select(p => p with { Date = p.Date.AddYears(1) }), true, "Asia/Shanghai", Image, default);
    Check(archive.Read(2027, true, null).Previous?.Seconds == 470);
    Check(archive.Read(2027, true, id).Previous == null);
    Console.WriteLine("Playback, access, archive isolation, publishing and comparisons passed");

    var publication = new Publication(root, archive, packages);
    var now = new DateTimeOffset(2026, 12, 30, 12, 0, 0, TimeSpan.Zero);
    var at = now.AddDays(2);
    Check(publication.LatestYear(2026) == 2026);
    Reject(() => publication.Save(2025, at, now));
    Reject(() => publication.Save(2026, now, now));
    publication.Save(2026, at, now);
    publication.Cancel();
    publication.PublishDue(at);
    Check(archive.Read(2026, false, null).Report.Seconds == 470);
    publication.Save(2026, at.AddHours(1), now);
    publication.Save(2026, at, now);
    var restarted = new Publication(root, new Archive(root), packages);
    Check(restarted.Pending() == new Schedule(2026, at));
    restarted.PublishDue(at.AddSeconds(-1));
    Check(archive.Read(2026, false, null).Report.Seconds == 470);
    Publication.Writer.Wait();
    try { restarted.PublishDue(at); }
    finally { Publication.Writer.Release(); }
    Check(restarted.Pending() != null);
    restarted.PublishDue(at.AddMinutes(1));
    Check(restarted.Pending() == null && archive.Years(true).SequenceEqual(new[] { 2027 }));
    Check(archive.Read(2026, false, null).Report.Seconds == 100);
    Check(archive.Read(2026, false, id).Report.Seconds == 100);
    Reject(() => publication.Save(2026, at, now));
    await archive.Generate(2026, plays, true, "UTC", Image, default);
    restarted.PublishDue(at.AddDays(1));
    Check(archive.Read(2026, false, null).Report.Seconds == 100);
    publication.Save(2026, at, now);
    Check(publication.ActiveBanner(at.AddMinutes(1)) == null);
    publication.Publish(2026, now);
    Check(publication.Pending() == null);
    Check(archive.Read(2026, false, null).Report.Seconds == 470);
    Console.WriteLine("Scheduling, rescheduling, cancellation, restart and manual publishing passed");

    Check(restarted.BannerSettings() == new BannerSettings(true, 7));
    Check(restarted.ActiveBanner(now) == new ActiveBanner(2026, now.AddDays(7)));
    Check(restarted.ActiveBanner(now.AddDays(7)) == null);
    Reject(() => publication.SaveBanner(true, 0));
    Reject(() => publication.SaveBanner(true, 366));
    publication.SaveBanner(false, 1);
    Check(restarted.ActiveBanner(now) == null);
    publication.SaveBanner(true, 1);
    Check(restarted.ActiveBanner(now.AddHours(23)) != null);
    Check(restarted.ActiveBanner(now.AddDays(1)) == null);
    await archive.Generate(2026, plays, false, "UTC", Image, default);
    var due = now.AddHours(2);
    publication.Save(2026, due, now);
    Check(restarted.ActiveBanner(due) == new ActiveBanner(2026, now.AddDays(1)));
    restarted.PublishDue(due.AddMinutes(5));
    var expected = new ActiveBanner(2026, due.AddMinutes(5).AddDays(1));
    Check(publication.ActiveBanner(due.AddHours(1)) == expected);
    await archive.Generate(2025, plays.Select(p => p with { Date = p.Date.AddYears(-1) }), true, "UTC", Image, default);
    new Publication(root, archive, releases).Publish(2025, due.AddHours(1));
    Check(publication.ActiveBanner(due.AddHours(1)) == expected);
    Console.WriteLine("Home script installation, banner settings, publication timing and expiry passed");

    if (args.Contains("--verify-export"))
    {
        var migrated = new Archive("data/plugin-export");
        foreach (var year in migrated.Years(false))
        {
            using var file = ZipFile.OpenRead($"data/plugin-export/reports/{year}.published");
            var total = file.Entries.Where(e => e.Name.Length == 32)
                .Sum(e => migrated.Read(year, false, Guid.Parse(e.Name)).Report.Seconds);
            Check(total == migrated.Read(year, false, null).Report.Seconds);
            Check(migrated.Read(year, false, Guid.NewGuid()).Report.Plays == 0);
            Console.WriteLine($"Verified exported year {year}");
        }
    }
}
finally
{
    Directory.Delete(root, true);
}

sealed class MockHttp(Func<HttpRequestMessage, HttpResponseMessage> handle) : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        => Task.FromResult(handle(request));
}
