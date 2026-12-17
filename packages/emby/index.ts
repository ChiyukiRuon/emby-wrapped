import { randomUUID } from 'node:crypto'
import { accountKey, decodeRows } from '../playback-reporting/index.ts'
import type { Play, Row } from '../playback-reporting/index.ts'
import type { Rank } from '../statistics/index.ts'
import { matchesTitle, resolveWorks } from './catalog.ts'
import type { Episode, Media } from './catalog.ts'

export type Identity = { user: string, name: string, admin: boolean }
export type Auth = { token: string, device: string, id: string }
export class Unauthorized extends Error {}

async function readJpeg(response: Response) {
    if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== 'image/jpeg') {
        await response.body?.cancel()
        return
    }
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of response.body) {
        size += part.length
        if (size > 1024 * 1024) return
        parts.push(part)
    }
    const bytes = Buffer.concat(parts)
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return bytes
}

export function embyClient(url: string, key: string) {
    const base = url.replace(/\/+$/, '').replace(/\/emby$/, '') + '/emby/'
    async function request(path: string, token: string, body?: object, device = 'wrapped-reports') {
        const response = await fetch(base + path, {
            method: body ? 'POST' : 'GET',
            headers: {
                'X-Emby-Authorization': 'Emby Client="Emby Wrapped", Device="Browser", DeviceId="' + device + '", Version="1.0"',
                ...(token && { 'X-Emby-Token': token }),
                'Content-Type': 'application/json'
            },
            redirect: 'error',
            signal: AbortSignal.timeout(30000),
            body: body && JSON.stringify(body)
        })
        if ([401, 403].includes(response.status)) throw new Unauthorized()
        if (!response.ok) throw new Error('Emby HTTP ' + response.status)
        if (response.status !== 204) return response.json()
    }
    return {
        withAdminSession(auth: Auth) {
            return embyClient(url, key || auth.token)
        },
        async covers(works: Rank[]) {
            const images = new Map<string, Buffer>()
            if (!key) return images
            const grouped = Map.groupBy(works.filter(w => w.mediaId && /^\d+$/.test(w.mediaId)), w => w.mediaId!)
            const ids = [...grouped.keys()]
            for (let start = 0; start < ids.length; start += 100) {
                const batch = ids.slice(start, start + 100)
                const data = await request('Items?EnableUserData=false&Fields=OriginalTitle,ProductionYear&Ids=' + batch.join(','), key)
                    .catch(() => undefined)
                if (!Array.isArray(data?.Items)) continue
                const queue: string[] = []
                for (const item of data.Items) {
                    const id = String(item.Id)
                    if (!batch.includes(id) || !item.ImageTags?.Primary || !item.Name) continue
                    // IDs can be reused after a library rebuild.
                    const records = grouped.get(id)!
                    for (const work of records) {
                        if (item.Type !== (work.movie ? 'Movie' : 'Series') || !matchesTitle(item, work.title)) {
                            delete work.mediaId
                        }
                    }
                    if (records.some(w => w.mediaId === id)) queue.push(id)
                }
                async function download() {
                    while (queue.length) {
                        const id = queue.shift()!
                        const bytes = await fetch(base + 'Items/' + id + '/Images/Primary?MaxWidth=480&MaxHeight=720&Format=jpg&Quality=85', {
                            headers: { 'X-Emby-Token': key }, redirect: 'error', signal: AbortSignal.timeout(8000)
                        }).then(readJpeg).catch(() => undefined)
                        if (bytes) images.set(id, bytes)
                    }
                }
                await Promise.all(Array.from({ length: 4 }, download))
            }
            return images
        },
        async login(Username: string, Pw: string): Promise<Auth> {
            const device = randomUUID()
            const data = await request('Users/AuthenticateByName', '', { Username, Pw }, device)
            if (!data?.AccessToken || !data.User?.Id) throw new Unauthorized()
            return { device, token: data.AccessToken, id: data.User.Id }
        },
        async me({ token, device, id }: Auth): Promise<Identity> {
            const data = await request('Users/' + encodeURIComponent(id), token, undefined, device)
            if (data?.Id !== id) throw new Unauthorized()
            return { user: accountKey(data.Id), name: data.Name, admin: data.Policy?.IsAdministrator === true }
        },
        async logout({ token, device }: Auth) {
            await request('Sessions/Logout', token, {}, device)
        },
        async resolveMedia(plays: Play[], historical = false) {
            if (!key || !plays.length) return
            const ids = [...new Set(plays.filter(p => p.kind === 'Episode' && /^\d+$/.test(p.id)).map(p => p.id))]
            const episodes = new Map<string, Episode>()
            for (let i = 0; i < ids.length; i += 100) {
                const batch = ids.slice(i, i + 100)
                const data = await request('Items?EnableImages=false&EnableUserData=false&Ids=' + batch.join(','), key)
                for (const item of data.Items) {
                    if (item.Type !== 'Episode' || !item.SeriesId || !item.SeriesName) continue
                    episodes.set(String(item.Id), item)
                }
            }
            // Include unplayed versions and replacement series for removed episodes.
            const items: Media[] = []
            const query = 'Items?Recursive=true&IncludeItemTypes=Movie,Series&EnableUserData=false' +
                '&Fields=OriginalTitle,ProductionYear,ProviderIds&EnableImageTypes=Primary&Limit=500&StartIndex='
            for (;;) {
                const page = await request(query + items.length, key)
                if (!page.Items.length && page.TotalRecordCount > items.length) throw new Error('媒体库分页不完整')
                items.push(...page.Items)
                if (page.TotalRecordCount == null || items.length >= page.TotalRecordCount) break
            }
            resolveWorks(plays, items, episodes, historical)
        },
        async playback(year: number) {
            if (!Number.isInteger(year) || year < 1900 || year > 9999 || !key) throw new Error('无效的年份或密钥')
            const rows: Row[] = []
            for (let offset = 0; ; offset += 1000) {
                const sql = 'SELECT DateCreated,UserId,ItemId,ItemType,ItemName,PlaybackMethod,ClientName,PlayDuration ' +
                    "FROM PlaybackActivity WHERE ItemType IN ('Movie','Episode') AND DateCreated >= '" + year +
                    "-01-01' AND DateCreated < '" + (year + 1) + "-01-01' ORDER BY DateCreated,rowid LIMIT 1000 OFFSET " + offset
                const page = decodeRows(await request('user_usage_stats/submit_custom_query', key, {
                    CustomQueryString: sql, ReplaceUserId: false
                }))
                rows.push(...page)
                if (page.length < 1000) break
            }
            return rows
        }
    }
}
