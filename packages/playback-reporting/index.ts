export type Row = Record<string, unknown>

export type Play = {
    date: string
    user: string
    id: string
    kind: 'Movie' | 'Episode'
    title: string
    seconds: number
    method: string
    client: string
    seriesId?: string
    series?: string
    coverId?: string
    work?: { id: string, title: string }
}

export function accountKey(id: string) {
    return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)
        ? id.replaceAll('-', '').toLowerCase()
        : /^[a-f0-9]{32}$/i.test(id) ? id.toLowerCase() : id
}

export function decodeRows(input: unknown): Row[] {
    if (Array.isArray(input) && input.length === 1 && input[0]?.results) input = input[0]
    if (input && typeof input === 'object' && 'results' in input) {
        const { results, columns, colums, message } = input as Row
        // Playback Reporting 2.1.0.7 spells this field "colums".
        const names = columns ?? colums
        if (message || !Array.isArray(results)) throw new Error('查询返回异常')
        if (Array.isArray(names)) {
            return results.map(row => {
                if (!Array.isArray(row) || row.length !== names.length) throw new Error('查询列数异常')
                return Object.fromEntries(names.map((name, i) => [name, row[i]]))
            })
        }
        input = results
    }
    if (!Array.isArray(input) || !input.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
        throw new Error('不支持的播放记录格式')
    }
    return input
}

function localDate(value: string, clock: Intl.DateTimeFormat) {
    const match = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/.exec(value)
    if (!match) return ''
    const [, day, time, zone] = match
    const local = day + 'T' + time
    const check = new Date(local + 'Z')
    if (!Number.isFinite(+check) || !check.toISOString().startsWith(local)) return ''
    // Both observed exports use server wall time without a UTC offset.
    if (!zone) return local
    const instant = new Date(local + zone)
    return Number.isFinite(+instant) ? clock.format(instant).replace(' ', 'T') : ''
}

export function normalize(rows: Row[], timeZone: string) {
    const clock = new Intl.DateTimeFormat('sv-SE', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    })
    const plays: Play[] = []
    let ignored = 0
    let invalid = 0
    for (const row of rows) {
        const kind = row.ItemType ?? row.item_type
        if (kind !== 'Movie' && kind !== 'Episode') {
            if (!kind) invalid++
            else ignored++
            continue
        }
        const date = localDate(String(row.DateCreated ?? row.date_created), clock)
        const seconds = Number(row.PlayDuration ?? row.play_time)
        const user = accountKey(String(row.UserId ?? row.user_id ?? '').trim())
        if (!date || !Number.isSafeInteger(seconds) || seconds <= 0 || !user) {
            invalid++
            continue
        }
        const title = String(row.ItemName ?? row.item_name ?? '').trim()
        const series = title.match(/^(.+?)\s*(?:[-–—·]\s*)?\b(?:S\d+E\d+|\d+x\d+)\b/i)?.[1]?.trim()
        plays.push({
            date, user, kind, seconds, title: title || '未知作品',
            id: String(row.ItemId ?? row.item_id ?? ''),
            client: String(row.ClientName ?? row.play_platform ?? '').trim() || '未知客户端',
            method: String(row.PlaybackMethod ?? row.play_method ?? '').trim(),
            series: String(row.SeriesName || series || ''),
            seriesId: String(row.SeriesId ?? '')
        })
    }
    return { plays, ignored, invalid }
}
