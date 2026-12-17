using System.Text.Json.Serialization;

namespace Emby.Wrapped;

internal sealed record Play(DateTime Date, Guid User, string Id, bool Movie, string Title, long Seconds,
    string Method, string Client, string? Series)
{
    internal string? MediaId { get; set; }
    internal string? WorkTitle { get; set; }
    internal bool VerifiedEpisode { get; set; }
    internal string? Key => MediaId != null ? "catalog:" + MediaId :
        Movie ? (Id.Length > 0 ? "movie:" + Id : null) : Series != null ? "series:" + Series : null;
}

internal sealed record Rank(string Title, long Seconds, int Audience, int Plays, bool Movie)
{
    [JsonIgnore] public string? MediaId { get; init; }
    public string? Cover { get; set; }
}

internal sealed record Boards(Rank[] Duration, Rank[] Audience);
internal sealed record Month(long Seconds, int Users, Rank? Favorite);
internal sealed record Totals(long Seconds, int Users);
internal sealed record Summary(string Scope, long Seconds, int Plays, int Users, int ActiveDays, int Longest,
    string? From, string? Through, string? First, int Works, int Missing, int Inferred, Boards Movies, Boards Series,
    Month[] Months, int[] Hours, int PeakHour, object Busiest, int Unknown, object[][] Clients, double? TranscodeRate,
    Rank[]? Background = null)
{
    internal IEnumerable<Rank> Featured() => Movies.Duration.Concat(Movies.Audience).Concat(Series.Duration)
        .Concat(Series.Audience).Concat(Months.Select(m => m.Favorite).OfType<Rank>())
        .Concat(Background ?? Array.Empty<Rank>());

    private static Rank[] RankWorks(IEnumerable<Play> plays) => plays.Where(p => p.Key != null)
        .GroupBy(p => p.Key).Select(group =>
        {
            var first = group.First();
            return new Rank(first.WorkTitle ?? (first.Movie ? first.Title : first.Series!), group.Sum(p => p.Seconds),
                group.Select(p => p.User).Distinct().Count(), group.Count(), first.Movie) { MediaId = first.MediaId };
        }).OrderByDescending(item => item.Seconds).ToArray();

    internal static Summary Calculate(Play[] plays, bool server)
    {
        var ranks = RankWorks(plays);
        Boards Top(bool movie)
        {
            var list = ranks.Where(r => r.Movie == movie).ToArray();
            return new(list.Take(5).ToArray(), server ? list.OrderByDescending(r => r.Audience).Take(5).ToArray() : Array.Empty<Rank>());
        }

        var days = plays.GroupBy(p => p.Date.Date).Select(g => (Day: g.Key, Seconds: g.Sum(p => p.Seconds))).ToArray();
        var busiest = days.OrderByDescending(d => d.Seconds).FirstOrDefault();
        int streak = 0, longest = 0, transcodes = 0, unknown = 0;
        var previous = DateTime.MinValue;
        foreach (var day in days)
        {
            streak = day.Day == previous.AddDays(1) ? streak + 1 : 1;
            longest = Math.Max(streak, longest);
            previous = day.Day;
        }
        var hours = new int[24];
        foreach (var play in plays)
        {
            hours[play.Date.Hour]++;
            if (play.Method.StartsWith("Transcode", StringComparison.OrdinalIgnoreCase)) transcodes++;
            else if (!play.Method.StartsWith("DirectPlay", StringComparison.OrdinalIgnoreCase) &&
                !play.Method.StartsWith("DirectStream", StringComparison.OrdinalIgnoreCase)) unknown++;
        }
        var months = plays.ToLookup(p => p.Date.Month);
        var clients = plays.GroupBy(p => p.Client).OrderByDescending(g => g.Count()).Take(5)
            .Select(g => new object[] { g.Key, g.Count() }).ToArray();
        var report = new Summary(server ? "server" : "personal", plays.Sum(p => p.Seconds), plays.Length,
            plays.Select(p => p.User).Distinct().Count(), days.Length, longest,
            plays.FirstOrDefault()?.Date.ToString("s"), plays.LastOrDefault()?.Date.ToString("s"),
            server ? null : plays.FirstOrDefault()?.Title, ranks.Length, plays.Count(p => p.Key == null),
            plays.Count(p => !p.Movie && p.Key != null && !p.VerifiedEpisode), Top(true), Top(false),
            Enumerable.Range(1, 12).Select(i => new Month(months[i].Sum(p => p.Seconds),
                months[i].Select(p => p.User).Distinct().Count(), RankWorks(months[i]).FirstOrDefault())).ToArray(),
            hours, Array.IndexOf(hours, hours.Max()),
            new { day = days.Length == 0 ? "" : busiest.Day.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), busiest.Seconds },
            unknown, clients, plays.Length == unknown ? null : (double)transcodes / (plays.Length - unknown));
        var featured = report.Featured().Select(work => work.MediaId).ToHashSet();
        var background = ranks.Where(work => work.MediaId != null && !featured.Contains(work.MediaId)).Take(12).ToArray();
        return report with { Background = background };
    }
}
