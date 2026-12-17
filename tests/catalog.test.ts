import { test } from 'node:test'
import assert from 'node:assert/strict'
import { embyClient } from '../packages/emby/index.ts'
import { resolveWorks } from '../packages/emby/catalog.ts'
import { normalize } from '../packages/playback-reporting/index.ts'
import { aggregate } from '../packages/statistics/index.ts'

function play(id: string, title: string, user = 'a', kind = 'Movie') {
    return {
        ItemId: id, ItemName: title, UserId: user, ItemType: kind,
        DateCreated: '2026-03-01 13:00:00', PlayDuration: 100
    }
}

test('电影跨版本归并，旧 ID 与原名也计入同一作品，账号去重且优先选有图版本', async t => {
    const base = { Type: 'Movie', Name: '星海！', OriginalTitle: 'Stars', ProviderIds: { Tmdb: '17' } }
    const versions = [{ ...base, Id: '2' }, { ...base, Id: '3', ImageTags: { Primary: 'yes' } }]
    const original = globalThis.fetch
    t.after(() => { globalThis.fetch = original })
    globalThis.fetch = async input => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/Images/Primary')) {
            assert.equal(url.pathname, '/emby/Items/3/Images/Primary')
            return new Response(Uint8Array.of(255, 216, 255, 217), { headers: { 'Content-Type': 'image/jpeg' } })
        }
        if (url.searchParams.has('Ids')) return Response.json({ Items: versions })
        const offset = Number(url.searchParams.get('StartIndex'))
        return Response.json({ Items: versions.slice(offset, offset + 1), TotalRecordCount: 2 })
    }
    const client = embyClient('https://example.invalid', 'key')
    const { plays } = normalize([play('1', '星海!'), play('2', 'Stars'), play('3', '星海！', 'b')], 'UTC')
    await client.resolveMedia(plays)
    const { server, personal } = aggregate(plays)
    assert.equal(server.works, 1)
    assert.equal(server.movies.audience.length, 1)
    const top = server.movies.audience[0]
    assert.deepEqual(top, { movie: true, title: '星海！', plays: 3, seconds: 300, audience: 2, mediaId: '3' })
    assert.deepEqual(server.movies.duration, [top])
    assert.deepEqual(server.months[2].favorite, top)
    assert.equal(personal.get('a')!.movies.duration[0].seconds, 200)
    assert.ok((await client.covers([top])).has('3'))
})

test('已移除的分集按唯一剧名补回系列，保留按标题推断的计数', () => {
    const { plays } = normalize([
        play('1', '星海 - S01E01', 'a', 'Episode'),
        play('2', '星海 - S01E02', 'b', 'Episode')
    ], 'UTC')
    resolveWorks(plays, [
        { Id: '5', Type: 'Series', Name: '星海' },
        { Id: '6', Type: 'Movie', Name: '星海' }
    ], new Map([['2', { SeriesId: '5', SeriesName: '星海' }]]), false)
    const { server, personal } = aggregate(plays)
    assert.equal(server.works, 1)
    assert.equal(server.inferred, 1)
    assert.equal(server.series.audience[0].audience, 2)
    assert.equal(personal.get('a')!.months[2].favorite?.mediaId, '5')
})

test('同名翻拍按来源 ID 和年份区分，歧义或错误年份不借用封面', () => {
    const { plays } = normalize([
        play('1', '星海'), play('2', '星海'), play('3', '星海'), play('4', '星海 (2000)'), play('5', '星海 (1999)')
    ], 'UTC')
    resolveWorks(plays, [
        { Id: '1', Type: 'Movie', Name: '星海', ProductionYear: 2000, ProviderIds: { Tmdb: '1' } },
        { Id: '2', Type: 'Movie', Name: '星海', ProductionYear: 2026, ProviderIds: { Tmdb: '2' } }
    ], new Map(), false)
    assert.deepEqual(plays.map(p => p.work?.id), ['1', '2', undefined, '1', undefined])
    assert.equal(aggregate(plays).server.works, 4)
})

test('已改名剧集可由留存分集验证旧名，单凭复用的 ID 不补图', () => {
    const { plays } = normalize([
        play('1', '旧名 - S01E01 - 第一幕', 'a', 'Episode'),
        play('2', '旧名 - S01E02 - 第二幕', 'a', 'Episode'),
        play('3', '另一部剧 - S01E03 - 第三幕', 'b', 'Episode')
    ], 'UTC')
    const series = { SeriesId: '10', SeriesName: '新名', ParentIndexNumber: 1 }
    resolveWorks(plays, [{ Type: 'Series', Name: '新名', Id: '10' }], new Map([
        ['1', { ...series, IndexNumber: 1, Name: '第一幕' }],
        ['3', { ...series, IndexNumber: 3, Name: '不同的标题' }]
    ]), false)
    assert.deepEqual(plays.map(p => p.work?.id), ['10', '10', undefined])
    assert.equal(aggregate(plays).server.works, 2)
})
