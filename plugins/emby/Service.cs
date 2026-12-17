using System.Text;
using System.Text.Json;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace Emby.Wrapped;

[Route("/Wrapped/Index", "GET")]
[Authenticated(AllowNullThrowIfInvalid = true)]
public sealed class WrappedIndex { }

[Route("/wrapper/{Year}", "GET")]
[Authenticated(AllowNullThrowIfInvalid = true)]
public sealed class PersonalPage
{
    public int Year { get; set; }
}

[Route("/wrapper/{Year}/server", "GET")]
[Authenticated(AllowNullThrowIfInvalid = true)]
public sealed class ServerPage
{
    public int Year { get; set; }
}

[Route("/Wrapped/schedule", "GET,POST")]
[Authenticated(Roles = "admin")]
public sealed class WrappedSchedule
{
    public int Year { get; set; }
    public string? PublishAt { get; set; }
    public bool Cancel { get; set; }
}

[Route("/Wrapped/catalog", "GET")]
[Authenticated]
public sealed class WrappedCatalog { }

[Route("/Wrapped/banner.js", "GET")]
[Authenticated(AllowNullThrowIfInvalid = true)]
public sealed class WrappedBannerScript { }

[Route("/Wrapped/banner", "GET")]
[Authenticated]
public sealed class WrappedBanner { }

[Route("/Wrapped/banner", "POST")]
[Authenticated(Roles = "admin")]
public sealed class WrappedBannerSettings
{
    public bool Enabled { get; set; }
    public int Days { get; set; }
}

[Route("/Wrapped/{Year}/pack", "GET")]
[Authenticated]
public sealed class WrappedPack
{
    public int Year { get; set; }
}

[Route("/Wrapped/{Year}/{Scope}/{State}", "GET")]
[Authenticated]
public sealed class WrappedReport
{
    public int Year { get; set; }
    public string Scope { get; set; } = "";
    public string State { get; set; } = "";
}

[Route("/Wrapped/{Year}/{Command}", "POST")]
[Authenticated(Roles = "admin")]
public sealed class WrappedManage
{
    public int Year { get; set; }
    public string Command { get; set; } = "";
    public string? Repository { get; set; }
    public string? Version { get; set; }
    public string? Activate { get; set; }
    public string? Zip { get; set; }
    public bool Complete { get; set; }
}

internal sealed record Viewer(Guid Id, string Name, bool Admin)
{
    internal bool CanRead(WrappedReport request) =>
        (request.Scope == "personal" || (Admin && request.Scope == "server")) &&
        (request.State == "published" || (Admin && request.State == "draft"));
}

public sealed class WrappedService : IService, IRequiresRequest
{
    private static readonly string Portal = Storage.Resource("portal.html");
    private static readonly string Key = Storage.Resource("public.pem");
    private readonly IAuthorizationContext auth;
    private readonly IUserManager users;
    private readonly IServerApplicationHost host;
    private readonly Archive archive;
    private readonly Packages packages;
    private readonly Publication publication;
    public IRequest Request { get; set; } = null!;
    private readonly IHttpResultFactory results;

    public WrappedService(IAuthorizationContext auth, IUserManager users, IServerApplicationHost host,
        IApplicationPaths paths, IHttpResultFactory results)
    {
        this.results = results;
        this.auth = auth;
        this.users = users;
        this.host = host;
        var root = Path.Combine(paths.DataPath, "emby-wrapped");
        packages = new Packages(root, Key);
        archive = new Archive(root);
        publication = new Publication(root, archive, packages);
    }

    private Viewer? Current()
    {
        var info = auth.GetAuthorizationInfo(Request);
        if (info?.User == null || string.IsNullOrEmpty(info.Token)) return null;
        var user = users.GetUserById(info.User.Id);
        if (user == null || user.Policy.IsDisabled || user.Id == Guid.Empty) return null;
        return new Viewer(user.Id, user.Name, user.Policy.IsAdministrator);
    }

    private object Result(byte[] bytes, string type) => results.GetResult(Request, new MemoryStream(bytes), type,
        new Dictionary<string, string>
        {
            ["Cache-Control"] = "private, no-store",
            ["X-Content-Type-Options"] = "nosniff",
            ["X-Frame-Options"] = "DENY",
            ["Referrer-Policy"] = "no-referrer"
        });

    private object Json(object value) => Result(JsonSerializer.SerializeToUtf8Bytes(value, Storage.Json), "application/json");

    private object Error(int status, string message)
    {
        Request.Response.StatusCode = status;
        return Json(new { error = message });
    }

    private object Page(int? year = null, bool server = false)
    {
        if (year is < 2000 or > 9999) return Error(404, "不支持该年份");
        if (server && Current() is { Admin: false })
        {
            Request.Response.AddHeader("Cache-Control", "private, no-store");
            var parent = Request.RawUrl.Split('?')[0].EndsWith('/') ? "../../" : "../";
            return results.GetRedirectResult(parent + year);
        }
        var html = Portal.Replace("__EMBY_SERVER_ID__", System.Net.WebUtility.HtmlEncode(host.SystemId));
        return Result(Encoding.UTF8.GetBytes(html), "text/html; charset=utf-8");
    }

    public object Get(WrappedIndex request) => Page();
    public object Get(PersonalPage request) => Page(request.Year);
    public object Get(ServerPage request) => Page(request.Year, true);
    public object Get(WrappedBannerScript request) =>
        Result(Encoding.UTF8.GetBytes(Storage.Resource("banner.js")), "application/javascript; charset=utf-8");

    public object Get(WrappedBanner request)
    {
        if (Current() == null) return Error(401, "请先登录");
        var now = DateTimeOffset.UtcNow;
        var banner = publication.ActiveBanner(now);
        return banner == null ? Json(new { }) : Json(new
        {
            banner.Year, remainingMs = (banner.ExpiresAt - now).TotalMilliseconds
        });
    }

    public object Post(WrappedBannerSettings request)
    {
        if (Current()?.Admin != true) return Error(403, "仅管理员可设置首页横幅");
        if (!Publication.Writer.Wait(0)) return Error(409, "另一项管理操作正在进行，请稍后重试");
        try
        {
            publication.SaveBanner(request.Enabled, request.Days);
            return Json(new { ok = true });
        }
        catch (InvalidDataException e) { return Error(400, e.Message); }
        finally { Publication.Writer.Release(); }
    }

    private object Settings()
    {
        var year = publication.LatestYear(DateTime.Now.Year);
        return Json(new { year, ready = archive.Years(true).Contains(year), pending = publication.Pending() });
    }

    public object Get(WrappedSchedule request)
    {
        if (Current()?.Admin != true) return Error(403, "仅管理员可设置定时发布");
        if (!Publication.Writer.Wait(0)) return Error(409, "另一项管理操作正在进行，请稍后重试");
        try { return Settings(); }
        finally { Publication.Writer.Release(); }
    }

    public object Post(WrappedSchedule request)
    {
        if (Current()?.Admin != true) return Error(403, "仅管理员可设置定时发布");
        if (!Publication.Writer.Wait(0)) return Error(409, "另一项管理操作正在进行，请稍后重试");
        try
        {
            if (request.Cancel) publication.Cancel();
            else
            {
                if (!DateTimeOffset.TryParseExact(request.PublishAt, "yyyy-MM-dd'T'HH:mm:ss.fff'Z'",
                    System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal,
                    out var at)) return Error(400, "发布时间无效");
                publication.Save(request.Year, at, DateTimeOffset.UtcNow);
            }
            return Settings();
        }
        catch (InvalidDataException e) { return Error(400, e.Message); }
        finally { Publication.Writer.Release(); }
    }

    public object Get(WrappedCatalog request)
    {
        var viewer = Current();
        if (viewer == null) return Error(401, "请先登录");
        return Json(new
        {
            viewer.Name, viewer.Admin, demo = false, currentYear = DateTime.Now.Year,
            published = archive.Years(false), drafts = viewer.Admin ? archive.Years(true) : Array.Empty<int>(),
            packages = viewer.Admin ? packages.List().ToArray() : null,
            banner = viewer.Admin ? publication.BannerSettings() : null
        });
    }

    public object Get(WrappedPack request)
    {
        var viewer = Current();
        if (viewer == null) return Error(401, "请先登录");
        if (!viewer.Admin && !archive.Years(false).Contains(request.Year)) return Error(403, "尚未发布");
        try { return Json(new { html = packages.Load(request.Year) }); }
        catch (Exception e) when (e is IOException or InvalidDataException or JsonException)
        {
            return Error(404, "年度资源包不可用，请联系管理员");
        }
    }

    public object Get(WrappedReport request)
    {
        var viewer = Current();
        if (viewer == null) return Error(401, "请先登录");
        if (!viewer.CanRead(request)) return Error(403, "无权访问此报告");
        try
        {
            return Json(archive.Read(request.Year, request.State == "draft", request.Scope == "personal" ? viewer.Id : null));
        }
        catch (FileNotFoundException) { return Error(404, "报告不存在"); }
        catch (Exception e) when (e is InvalidDataException or JsonException) { return Error(500, "无法读取年度快照"); }
    }

    public async Task<object> Post(WrappedManage request)
    {
        if (Current()?.Admin != true) return Error(403, "仅管理员可管理报告");
        var year = request.Year;
        if (year < 2000 || year > DateTime.Now.Year) return Error(400, "不支持该年份");
        if (!await Publication.Writer.WaitAsync(0)) return Error(409, "另一项管理操作正在进行，请稍后重试");
        var cancel = Request.CancellationToken;
        try
        {
            switch (request.Command)
            {
                case "install":
                    if (request.Activate != null) packages.Activate(year, request.Activate);
                    else if (request.Zip != null)
                    {
                        if (request.Zip.Length > (Packages.MaxBytes + 2) / 3 * 4) return Error(400, "ZIP 过大");
                        packages.Install(year, Convert.FromBase64String(request.Zip));
                    }
                    else if (request.Repository != null && request.Version != null)
                    {
                        var bytes = await Packages.Download(request.Repository, year, request.Version, cancel);
                        if (Current()?.Admin != true) return Error(403, "管理员权限已变更");
                        packages.Install(year, bytes, request.Version);
                    }
                    else return Error(400, "请选择年度包");
                    break;
                case "generate":
                    packages.Load(year);
                    var source = new Playback(host.HttpPort, auth.GetAuthorizationInfo(Request).Token, cancel);
                    var zone = TimeZoneInfo.Local;
                    var plays = await source.Read(year, zone);
                    if (plays.Count == 0) return Error(422, "该年度没有有效记录，请检查 Playback Reporting");
                    await source.Resolve(plays);
                    var timeZone = TimeZoneInfo.TryConvertWindowsIdToIanaId(zone.Id, out var iana) ? iana : zone.Id;
                    await archive.Generate(year, plays, request.Complete && year < DateTime.Now.Year, timeZone, source.Cover, cancel);
                    break;
                case "publish":
                    publication.Publish(year, DateTimeOffset.UtcNow, Request.Logger);
                    break;
                default: return Error(400, "不支持的操作");
            }
            return Json(new { ok = true });
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException)
        {
            return Error(502, request.Command == "install" ? "下载失败，请检查仓库、版本和网络，或导入 ZIP" :
                "无法从本机 Emby 读取数据，请检查 HTTP 端口、管理员权限和 Playback Reporting");
        }
        catch (Exception e) when (e is IOException or InvalidDataException or FormatException or JsonException or
            System.Security.Cryptography.CryptographicException)
        {
            return Error(400, request.Command == "install" ? "安装失败，请检查签名、年份、版本冲突及包完整性" :
                "操作失败，请检查年度包、播放数据、草稿和存储目录");
        }
        finally { Publication.Writer.Release(); }
    }
}
