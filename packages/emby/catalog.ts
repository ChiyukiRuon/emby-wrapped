import type { Play } from '../playback-reporting/index.ts'

export type Media = {
    Id: string
    Type: 'Movie' | 'Series'
    Name: string
    OriginalTitle?: string
    ProductionYear?: number
    ProviderIds?: Record<string, string>
    ImageTags?: { Primary?: string }
}

export type Episode = {
    SeriesId: string
    SeriesName: string
    Name?: string
    ParentIndexNumber?: number
    IndexNumber?: number
}

function parseTitle(value: string) {
    const title = value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
    const year = title.match(/\s*\((\d{4})\)$/)
    return { name: year ? title.slice(0, year.index) : title, year: year?.[1] }
}

function aliases(item: Media) {
    return [item.Name, item.OriginalTitle].filter((s): s is string => !!s).map(parseTitle)
}

export function matchesTitle(item: Media, title: string) {
    const { name, year } = parseTitle(title)
    return !!name && aliases(item).some(alias => {
        const release = item.ProductionYear || alias.year
        return alias.name === name && (!year || !release || year === String(release))
    })
}

function workKey(item: Media) {
    for (const provider of ['Tmdb', 'Imdb', 'Tvdb']) {
        const id = item.ProviderIds?.[provider]
        if (id) return [item.Type, provider, id].join(':')
    }
    return item.Type + ':emby:' + item.Id
}

function sameEpisode(title: string, episode: Episode) {
    const parts = /\b(?:S(\d+)E|(\d+)x)(\d+)\b\s*[-–—·]?\s*(.+)$/i.exec(title)
    if (!parts || !episode.Name || Number(parts[3]) !== episode.IndexNumber) return false
    if (episode.ParentIndexNumber != null && Number(parts[1] || parts[2]) !== episode.ParentIndexNumber) return false
    return parts[4].normalize('NFKC') === episode.Name.trim().normalize('NFKC')
}

export function resolveWorks(plays: Play[], items: Media[], episodes: Map<string, Episode>, historical: boolean) {
    const byId = new Map<string, Media>()
    const byName = new Map<string, Media[]>()
    const representative = new Map<string, Media>()
    for (const item of items) {
        if (!item.Name || !/^\d+$/.test(item.Id) || !['Series', 'Movie'].includes(item.Type)) continue
        byId.set(String(item.Id), item)
        for (const { name } of aliases(item)) {
            const key = item.Type + ':' + name
            const list = byName.get(key) ?? []
            list.push(item)
            byName.set(key, list)
        }
        const key = workKey(item)
        const current = representative.get(key)
        if (!current || (!current.ImageTags?.Primary && item.ImageTags?.Primary)) representative.set(key, item)
    }

    // A matching episode ID, episode number and episode title can confirm an older
    // series name. Other episodes under that name may since have left the library.
    const oldNames = new Map<string, Set<Media>>()
    if (!historical) {
        for (const play of plays) {
            if (play.kind !== 'Episode' || !play.series) continue
            const episode = episodes.get(play.id)
            if (!episode || !sameEpisode(play.title, episode)) continue
            const series = byId.get(String(episode.SeriesId))
            if (series?.Type !== 'Series' || matchesTitle(series, play.series)) continue
            const name = parseTitle(play.series).name
            const list = oldNames.get(name) ?? new Set()
            list.add(series)
            oldNames.set(name, list)
        }
    }

    function lookup(type: Media['Type'], id: string | undefined, title: string) {
        const { name, year } = parseTitle(title)
        const renamed = type === 'Series' && !year ? oldNames.get(name) : undefined
        const direct = id && byId.get(id)
        if (direct && direct.Type === type && (matchesTitle(direct, title) || renamed?.has(direct))) return direct
        // A stale ID can point to a different work. Only recover an unambiguous title.
        const candidates = byName.get(type + ':' + name) ?? []
        const matches = candidates.filter(item => matchesTitle(item, title))
        if (renamed) matches.push(...renamed)
        if (new Set(matches.map(workKey)).size === 1) return matches[0]
    }

    for (const play of plays) {
        const movie = play.kind === 'Movie'
        const episode = !movie && episodes.get(play.id)
        const title = movie ? play.title : play.series || (episode && !historical && episode.SeriesName)
        if (!title || title === '未知作品') continue
        const id = movie ? play.id : play.seriesId || (episode ? String(episode.SeriesId) : undefined)
        const match = lookup(movie ? 'Movie' : 'Series', id, title)
        if (!match) continue
        const work = representative.get(workKey(match))!
        if (historical) {
            // Exported reports retain their original titles and grouping.
            play.coverId = String(matchesTitle(work, title) ? work.Id : match.Id)
            continue
        }
        play.work = { id: String(work.Id), title: work.Name }
        if (episode && String(match.Id) === id) play.seriesId = id
    }
}
