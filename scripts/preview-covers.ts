import { mkdirSync, writeFileSync } from 'node:fs'
import { embyClient } from '../packages/emby/index.ts'
import type { Rank } from '../packages/statistics/index.ts'
import type { DemoTitle } from '../apps/server/demo.ts'

const { EMBY_URL, EMBY_API_KEY } = process.env
if (!EMBY_URL || !EMBY_API_KEY) throw new Error('需要 EMBY_URL 和 EMBY_API_KEY')
const base = EMBY_URL.replace(/\/+$/, '').replace(/\/emby$/, '') + '/emby/'
const client = embyClient(EMBY_URL, EMBY_API_KEY)
const catalog: DemoTitle[] = []
const selected = new Set(process.argv.slice(2))
if (!selected.size) throw new Error('请指定要在本机演示的电影和剧集 ID')
if ([...selected].some(id => !/^\d+$/.test(id)) || selected.size > 30) throw new Error('请提供最多 30 个数字 ID')
const response = await fetch(base + 'Items?EnableUserData=false&Ids=' + [...selected].join(','), {
    headers: { 'X-Emby-Token': EMBY_API_KEY }, redirect: 'error', signal: AbortSignal.timeout(15000)
})
if (!response.ok) throw new Error('媒体库查询失败')
const { Items } = await response.json()
for (const type of ['Movie', 'Series']) {
    const works: Rank[] = []
    for (const item of Items) {
        if (item.Type !== type || !selected.has(String(item.Id))) continue
        if (!item.ImageTags?.Primary || works.some(w => w.title === item.Name) || !item.Name) continue
        works.push({ title: item.Name, mediaId: String(item.Id), movie: type === 'Movie', seconds: 0, plays: 0, audience: 0 })
    }
    const covers = await client.covers(works)
    for (const work of works) {
        const jpeg = covers.get(work.mediaId ?? '')
        if (jpeg) catalog.push({ movie: work.movie, title: work.title, jpeg: jpeg.toString('base64') })
    }
    console.log(type, covers.size)
    if (!covers.size) throw new Error('未获得可用的封面')
}
mkdirSync('data', { recursive: true })
writeFileSync('data/preview-covers.json', JSON.stringify(catalog), { mode: 0o600 })
