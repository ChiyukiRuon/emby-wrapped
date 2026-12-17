using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Emby.Wrapped;

internal static class Storage
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull
    };

    internal static string Resource(string name)
    {
        using var reader = new StreamReader(typeof(Storage).Assembly.GetManifestResourceStream(name)!);
        return reader.ReadToEnd();
    }

    internal static void Replace(string path, byte[] bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + "." + Guid.NewGuid().ToString("N");
        try
        {
            File.WriteAllBytes(temporary, bytes);
            File.Move(temporary, path, true);
        }
        finally { File.Delete(temporary); }
    }

    internal static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
}

internal sealed record PackInfo(int Year, string Version, bool Active);
internal sealed record Manifest(int Year, string Version, int Api, int Schema, string[] Scopes, string Entry, string Sha256);

internal sealed class Packages
{
    internal const int MaxBytes = 8 * 1024 * 1024;
    private readonly string root;
    private readonly string publicKey;
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
    private static readonly Regex VersionPattern = new(@"\A[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}\z");

    internal Packages(string directory, string key)
    {
        root = Path.Combine(directory, "packages");
        publicKey = key;
    }

    private string Folder(int year) => Path.Combine(root, year.ToString());
    private string Current(int year) => Path.Combine(Folder(year), "current");
    private static string Version(string value) => VersionPattern.IsMatch(value ?? "")
        ? value! : throw new InvalidDataException("无效的资源包版本");

    internal IEnumerable<PackInfo> List()
    {
        if (!Directory.Exists(root)) yield break;
        foreach (var folder in Directory.EnumerateDirectories(root))
        {
            if (!int.TryParse(Path.GetFileName(folder), out var year) || !File.Exists(Current(year))) continue;
            var active = File.ReadAllText(Current(year));
            foreach (var file in Directory.EnumerateFiles(folder, "*.zip"))
            {
                var version = Path.GetFileNameWithoutExtension(file);
                if (VersionPattern.IsMatch(version)) yield return new(year, version, version == active);
            }
        }
    }

    private static byte[] Read(ZipArchive zip, string name, int limit)
    {
        var entry = zip.GetEntry(name) ?? throw new InvalidDataException("缺少资源包文件");
        if (entry.Length <= 0 || entry.Length > limit) throw new InvalidDataException("资源文件大小异常");
        using var stream = entry.Open();
        var bytes = new byte[entry.Length];
        int count = 0;
        while (count < bytes.Length)
        {
            var n = stream.Read(bytes, count, bytes.Length - count);
            if (n == 0) throw new InvalidDataException("文件不完整");
            count += n;
        }
        if (stream.ReadByte() != -1) throw new InvalidDataException("资源文件超出限制");
        return bytes;
    }

    private (Manifest Info, byte[] Html) Verify(int year, byte[] bytes, string? expected)
    {
        if (bytes.Length > MaxBytes) throw new InvalidDataException("ZIP 过大");
        using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        if (zip.Entries.Count != 3) throw new InvalidDataException("ZIP 文件列表异常");
        var manifest = Read(zip, "manifest.json", 4096);
        using var rsa = RSA.Create();
        rsa.ImportFromPem(publicKey);
        if (!rsa.VerifyData(manifest, Read(zip, "manifest.sig", 1024), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new InvalidDataException("签名不匹配");
        var info = JsonSerializer.Deserialize<Manifest>(manifest, Storage.Json);
        if (info == null || info.Year != year || info.Api != 1 || info.Schema != 1 || info.Entry != "index.html" ||
            info.Scopes == null || !info.Scopes.SequenceEqual(new[] { "personal", "server" }) ||
            (expected != null && expected != info.Version)) throw new InvalidDataException("版本或年份不匹配");
        Version(info.Version);
        var html = Read(zip, info.Entry, 16 * 1024 * 1024);
        if (info.Sha256 != Storage.Hash(html)) throw new InvalidDataException("内容校验失败");
        return (info, html);
    }

    internal void Install(int year, byte[] bytes, string? expected = null)
    {
        var (info, _) = Verify(year, bytes, expected);
        var path = Path.Combine(Folder(year), info.Version + ".zip");
        if (File.Exists(path) && !File.ReadAllBytes(path).SequenceEqual(bytes))
            throw new InvalidDataException("版本号已使用");
        Storage.Replace(path, bytes);
        Storage.Replace(Current(year), Encoding.ASCII.GetBytes(info.Version));
    }

    internal void Activate(int year, string version)
    {
        Load(year, version);
        Storage.Replace(Current(year), Encoding.ASCII.GetBytes(version));
    }

    internal string Load(int year, string? version = null)
    {
        version ??= File.ReadAllText(Current(year));
        var bytes = File.ReadAllBytes(Path.Combine(Folder(year), Version(version) + ".zip"));
        return Encoding.UTF8.GetString(Verify(year, bytes, version).Html);
    }

    internal static async Task<byte[]> Download(string repo, int year, string version, CancellationToken token,
        HttpClient? transport = null)
    {
        if (!Regex.IsMatch(repo, @"\A[A-Za-z0-9-]{1,39}/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\z"))
            throw new InvalidDataException("无效仓库");
        var url = new Uri($"https://github.com/{repo}/releases/download/report-{year}-v{Version(version)}/emby-wrapped-{year}-{version}.zip");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(60));
        for (var i = 0; i < 4; i++)
        {
            using var response = await (transport ?? Client).GetAsync(url, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if ((int)response.StatusCode is 301 or 302 or 303 or 307 or 308 && response.Headers.Location is Uri location)
            {
                url = new Uri(url, location);
                if (url.Scheme != "https" || !url.IsDefaultPort || url.UserInfo != "" ||
                    url.Host is not ("github.com" or "release-assets.githubusercontent.com" or "objects.githubusercontent.com"))
                    throw new InvalidDataException("下载地址异常");
                continue;
            }
            response.EnsureSuccessStatusCode();
            return await ReadLimited(response.Content, MaxBytes, timeout.Token);
        }
        throw new InvalidDataException("重定向过多");
    }

    internal static async Task<byte[]> ReadLimited(HttpContent content, int limit, CancellationToken token)
    {
        if (content.Headers.ContentLength > limit) throw new InvalidDataException("响应过大");
        using var input = await content.ReadAsStreamAsync(token);
        using var output = new MemoryStream();
        var buffer = new byte[65536];
        int count;
        while ((count = await input.ReadAsync(buffer, token)) != 0)
        {
            if (output.Length + count > limit) throw new InvalidDataException("响应过大");
            output.Write(buffer, 0, count);
        }
        return output.ToArray();
    }
}
