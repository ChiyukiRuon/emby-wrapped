using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Emby.Wrapped;

internal sealed class Playback
{
    private static readonly HttpClient Local = new(new HttpClientHandler
    {
        UseProxy = false, AllowAutoRedirect = false, UseCookies = false
    }) { Timeout = TimeSpan.FromSeconds(30) };
    private readonly HttpClient client;
    private readonly string endpoint;
    private readonly string token;
    private readonly CancellationToken cancel;

    internal Playback(int port, string token, CancellationToken cancel, HttpClient? transport = null)
    {
        client = transport ?? Local;
        endpoint = $"http://127.0.0.1:{port}/emby/";
        this.token = token;
        this.cancel = cancel;
    }

    private async Task<HttpResponseMessage> Send(string path, object? body = null)
    {
        using var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, endpoint + path);
        request.Headers.Add("X-Emby-Token", token);
        if (body != null)
            request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        return await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancel);
    }

    private async Task<JsonElement> Query(string path, object? body = null)
    {
        using var response = await Send(path, body);
        response.EnsureSuccessStatusCode();
        using var stream = await response.Content.ReadAsStreamAsync(cancel);
        return await JsonSerializer.DeserializeAsync<JsonElement>(stream, cancellationToken: cancel);
    }

    internal async Task<byte[]?> Cover(string id)
    {
        try
        {
            using var response = await Send($"Items/{id}/Images/Primary?MaxWidth=480&MaxHeight=720&Format=jpg&Quality=85");
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentType?.MediaType != "image/jpeg") return null;
            var bytes = await Packages.ReadLimited(response.Content, 1024 * 1024, cancel);
            return bytes.Length > 3 && bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255 ? bytes : null;
        }
        catch (Exception e) when (!cancel.IsCancellationRequested &&
            e is HttpRequestException or IOException or InvalidDataException or OperationCanceledException) { return null; }
    }

    private const string Fields = "DateCreated,UserId,ItemId,ItemType,ItemName,PlaybackMethod,ClientName,PlayDuration";
    private static readonly Regex Episode = new(@"^(.+?)\s*(?:[-–—·]\s*)?\b(?:S(\d+)E|(\d+)x)(\d+)\b\s*[-–—·]?\s*(.*)$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));

    internal static Play? Parse(JsonElement row, TimeZoneInfo zone)
    {
        var values = row.EnumerateArray().Select(x => x.ToString().Trim()).ToArray();
        if (values.Length != 8) throw new InvalidDataException("播放记录列数异常");
        if (!Guid.TryParse(values[1], out var user) || user == Guid.Empty ||
            values[3] is not ("Movie" or "Episode") || !int.TryParse(values[7], out var seconds) || seconds <= 0 ||
            !DateTime.TryParseExact(values[0].Replace(' ', 'T'), "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK",
                CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var date)) return null;
        if (date.Kind != DateTimeKind.Unspecified) date = TimeZoneInfo.ConvertTime(date, zone);
        var match = Episode.Match(values[4]);
        return new Play(date, user, values[2], values[3] == "Movie", values[4].Length == 0 ? "未知作品" : values[4],
            seconds, values[5], values[6].Length == 0 ? "未知客户端" : values[6],
            match.Success ? match.Groups[1].Value.Trim() : null);
    }

    internal async Task<List<Play>> Read(int year, TimeZoneInfo zone)
    {
        var plays = new List<Play>();
        for (var offset = 0; ; offset += 1000)
        {
            // Include adjacent days so timestamps with an explicit offset survive year conversion.
            var sql = $"SELECT {Fields} FROM PlaybackActivity WHERE ItemType IN ('Movie','Episode') " +
                $"AND DateCreated >= '{year - 1}-12-30' AND DateCreated < '{year + 1}-01-03' " +
                $"ORDER BY DateCreated,rowid LIMIT 1000 OFFSET {offset}";
            var page = await Query("user_usage_stats/submit_custom_query", new { CustomQueryString = sql, ReplaceUserId = false });
            var names = page.TryGetProperty("colums", out var columns) ? columns : page.GetProperty("columns");
            if ((page.TryGetProperty("message", out var error) && error.ToString().Length > 0) ||
                !names.EnumerateArray().Select(n => n.ToString()).SequenceEqual(Fields.Split(',')))
                throw new InvalidDataException("播放查询返回异常");
            var rows = page.GetProperty("results");
            foreach (var row in rows.EnumerateArray())
            {
                var play = Parse(row, zone);
                if (play?.Date.Year == year) plays.Add(play);
            }
            if (rows.GetArrayLength() < 1000) break;
        }
        return plays;
    }

    private static string Field(JsonElement item, string key) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value) ? value.ToString() : "";

    private static (string Name, string Year) Title(string title)
    {
        var normalized = Regex.Replace(title.Normalize(NormalizationForm.FormKC).Trim(), @"\s+", " ").ToLowerInvariant();
        var match = Regex.Match(normalized, @"\s*\(([0-9]{4})\)$");
        return match.Success ? (normalized[..match.Index], match.Groups[1].Value) : (normalized, "");
    }

    private sealed record Work(string Id, string Key, string Name, string Year, bool Primary);

    internal async Task Resolve(List<Play> plays)
    {
        var episodes = new Dictionary<string, JsonElement>();
        foreach (var ids in plays.Where(p => !p.Movie && Regex.IsMatch(p.Id, @"\A[0-9]+\z")).Select(p => p.Id).Distinct().Chunk(100))
        {
            var page = await Query("Items?EnableImages=false&EnableUserData=false&Ids=" + string.Join(",", ids));
            foreach (var item in page.GetProperty("Items").EnumerateArray())
                if (Field(item, "Type") == "Episode") episodes[Field(item, "Id")] = item;
        }
        var names = new List<(string Alias, Work Work)>();
        var works = new Dictionary<string, Work>();
        var byId = new Dictionary<string, Work>();
        int offset = 0;
        while (true)
        {
            var page = await Query("Items?Recursive=true&IncludeItemTypes=Movie,Series&EnableUserData=false" +
                "&Fields=OriginalTitle,ProductionYear,ProviderIds&EnableImageTypes=Primary&Limit=500&StartIndex=" + offset);
            var items = page.GetProperty("Items");
            foreach (var item in items.EnumerateArray())
            {
                var id = Field(item, "Id");
                var type = Field(item, "Type");
                var name = Field(item, "Name");
                if (type is not ("Movie" or "Series") || !Regex.IsMatch(id, @"\A[0-9]+\z") || name.Length == 0) continue;
                item.TryGetProperty("ProviderIds", out var providers);
                item.TryGetProperty("ImageTags", out var images);
                var provider = new[] { "Tmdb", "Imdb", "Tvdb" }.FirstOrDefault(k => Field(providers, k).Length > 0);
                var key = type + ":" + (provider == null ? "emby:" + id : provider + ":" + Field(providers, provider));
                var work = new Work(id, key, name, Field(item, "ProductionYear"), Field(images, "Primary").Length > 0);
                if (!works.TryGetValue(key, out var old) || (!old.Primary && work.Primary)) works[key] = work;
                byId[id] = work;
                foreach (var alias in new[] { name, Field(item, "OriginalTitle") }.Where(s => s.Length > 0))
                    names.Add((type + ":" + Title(alias).Name, work));
            }
            offset += items.GetArrayLength();
            if (!page.TryGetProperty("TotalRecordCount", out var count) || offset >= count.GetInt32()) break;
            if (items.GetArrayLength() == 0) throw new InvalidDataException("媒体库分页不完整");
        }

        foreach (var play in plays.Where(p => !p.Movie && p.Series != null))
        {
            if (!episodes.TryGetValue(play.Id, out var item) || !byId.TryGetValue(Field(item, "SeriesId"), out var series)) continue;
            var parts = Episode.Match(play.Title).Groups;
            if (parts[5].Length > 0 && parts[5].Value.Trim().Normalize() == Field(item, "Name").Trim().Normalize() &&
                int.TryParse(parts[4].Value, out var number) && number.ToString() == Field(item, "IndexNumber") &&
                (Field(item, "ParentIndexNumber") == "" || (int.TryParse(parts[2].Value + parts[3].Value, out var season) &&
                    season.ToString() == Field(item, "ParentIndexNumber"))))
                names.Add(("Series:" + Title(play.Series!).Name, series));
        }
        var lookup = names.ToLookup(x => x.Alias, x => x.Work);
        foreach (var play in plays)
        {
            episodes.TryGetValue(play.Id, out var item);
            var id = play.Movie ? play.Id : Field(item, "SeriesId");
            var (name, year) = Title(play.Movie ? play.Title : play.Series ?? Field(item, "SeriesName"));
            var candidates = lookup[(play.Movie ? "Movie:" : "Series:") + name]
                .Where(w => year == "" || w.Year == "" || w.Year == year).ToArray();
            var selected = candidates.FirstOrDefault(w => w.Id == id);
            if (selected == null && candidates.Select(w => w.Key).Distinct().Count() == 1) selected = candidates[0];
            if (selected == null) continue;
            var work = works[selected.Key];
            play.MediaId = work.Id;
            play.WorkTitle = work.Name;
            play.VerifiedEpisode = !play.Movie && selected.Id == id;
        }
    }
}
