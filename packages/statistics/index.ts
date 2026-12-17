import type { Play } from '../playback-reporting/index.ts'

export type Rank = {
    title: string
    seconds: number
    audience: number
    plays: number
    movie: boolean
    mediaId?: string
    cover?: string
}
type Work = Omit<Rank, 'audience'> & { viewers: Set<string> }
export type Scope = 'personal' | 'server'

function peak(values: number[]) {
    return values.indexOf(Math.max(...values))
}

function nextDay(day: string) {
    return Date.parse(day) + 86400000
}

export function summarize(input: Play[], scope: Scope) {
    const plays = input.toSorted((a, b) => a.date.localeCompare(b.date))
    const months = Array.from({ length: 12 }, () => ({
        seconds: 0, users: new Set<string>(), works: new Map<string, Work>()
    }))
    const hours: number[] = Array(24).fill(0)
    const clients = new Map<string, number>()
    const days = new Map<string, number>()
    const works = new Map<string, Work>()
    const users = new Set<string>()
    let unknown = 0
    let transcodes = 0
    let missing = 0
    let inferred = 0
    let seconds = 0

    for (const p of plays) {
        const day = p.date.slice(0, 10)
        const month = months[Number(day.slice(5, 7)) - 1]
        users.add(p.user)
        seconds += p.seconds
        month.seconds += p.seconds
        month.users.add(p.user)
        hours[Number(p.date.slice(11, 13))]++
        days.set(day, (days.get(day) ?? 0) + p.seconds)
        clients.set(p.client, (clients.get(p.client) ?? 0) + 1)
        if (/^transcode/i.test(p.method)) transcodes++
        else if (!/^direct(play|stream)/i.test(p.method)) unknown++

        const movie = p.kind === 'Movie'
        const id = p.work?.id || (movie ? p.id : p.seriesId || p.series)
        if (!id) {
            missing++
            continue
        }
        if (!movie && !p.seriesId) inferred++
        const key = p.kind + (p.work ? ':catalog:' : ':') + id
        for (const group of [works, month.works]) {
            const work = group.get(key) ?? {
                title: p.work?.title || (movie ? p.title : p.series || '未知剧集'),
                mediaId: p.work?.id || p.coverId || (movie ? p.id : p.seriesId),
                movie, plays: 0, seconds: 0, viewers: new Set<string>()
            }
            if (!work.mediaId && p.coverId) work.mediaId = p.coverId
            work.viewers.add(p.user)
            work.seconds += p.seconds
            work.plays++
            group.set(key, work)
        }
    }

    let previous = ''
    let streak = 0
    let longest = 0
    let busiest = { day: '', seconds: 0 }
    for (const [day, seconds] of days) {
        streak = previous && nextDay(previous) === Date.parse(day) ? streak + 1 : 1
        longest = Math.max(streak, longest)
        previous = day
        if (seconds > busiest.seconds) busiest = { day, seconds }
    }
    const byDuration = (group: Map<string, Work>) => [...group.values()]
        .map(({ viewers, ...work }) => ({ ...work, audience: viewers.size }))
        .sort((a, b) => b.seconds - a.seconds)
    const annual = byDuration(works)
    const rank = (movie: boolean) => {
        const list = annual.filter(w => w.movie === movie)
        return {
            duration: list.slice(0, 5),
            audience: scope === 'server' ? list.toSorted((a, b) => b.audience - a.audience).slice(0, 5) : []
        }
    }
    const known = plays.length - unknown
    const report = {
        scope, seconds, plays: plays.length, users: users.size, activeDays: days.size, longest,
        from: plays.at(0)?.date, through: plays.at(-1)?.date,
        first: scope === 'personal' ? plays.at(0)?.title : undefined,
        works: works.size, missing, inferred, movies: rank(true), series: rank(false),
        months: months.map(m => ({
            seconds: m.seconds, users: m.users.size, favorite: byDuration(m.works).at(0)
        })),
        background: [] as Rank[],
        hours, peakHour: peak(hours), busiest, unknown,
        clients: [...clients].sort((a, b) => b[1] - a[1]).slice(0, 5),
        transcodeRate: known ? transcodes / known : null
    }
    const featured = new Set(featuredWorks(report).map(work => work.mediaId))
    report.background = annual.filter(work => work.mediaId && !featured.has(work.mediaId)).slice(0, 12)
    return report
}

export type Summary = Omit<ReturnType<typeof summarize>, 'background'> & { background?: Rank[] }

export function featuredWorks(report: Summary): Rank[] {
    return [
        ...report.movies.duration, ...report.series.duration,
        ...report.movies.audience, ...report.series.audience,
        ...report.months.flatMap(m => m.favorite ? [m.favorite] : []),
        ...(report.background ?? [])
    ]
}

export function aggregate(plays: Play[]) {
    const groups = Map.groupBy(plays, p => p.user)
    return {
        server: summarize(plays, 'server'),
        personal: new Map([...groups].map(([user, list]) => [user, summarize(list, 'personal')]))
    }
}
