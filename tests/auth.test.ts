import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../apps/server/app.ts'
import { openArchive } from '../apps/server/archive.ts'
import { embyClient } from '../packages/emby/index.ts'
import { normalize } from '../packages/playback-reporting/index.ts'

test('模拟 Emby 认证、草稿、隔离、撤权和退出', async t => {
    let admin = true
    let imageDownloads = 0
    const realFetch = globalThis.fetch
    globalThis.fetch = async (input, options) => {
        const url = new URL(String(input))
        const token = new Headers(options?.headers).get('X-Emby-Token')
        if (url.pathname === '/emby/Users/AuthenticateByName') {
            const { Username } = JSON.parse(String(options?.body))
            return Response.json({ AccessToken: 'secret-' + Username, User: { Id: Username } })
        }
        if (url.pathname.startsWith('/emby/Users/')) {
            const user = url.pathname.split('/').at(-1)
            if (token !== 'secret-' + user) return new Response(null, { status: 401 })
            return Response.json({ Id: user, Name: user, Policy: { IsAdministrator: user === 'owner' && admin } })
        }
        if (url.pathname.endsWith('/Sessions/Logout')) return new Response(null, { status: 204 })
        if (token !== 'test-key') return new Response(null, { status: 403 })
        if (url.pathname === '/emby/Items') {
            return Response.json({ Items: [
                { Id: '10', Type: 'Movie', Name: 'Movie A', ImageTags: { Primary: 'test' } },
                { Id: '11', Type: 'Movie', Name: 'Reused ID', ImageTags: { Primary: 'test' } }
            ] })
        }
        if (url.pathname === '/emby/Items/10/Images/Primary') {
            imageDownloads++
            return new Response(Uint8Array.of(255, 216, 255, 217), { headers: { 'content-type': 'image/jpeg' } })
        }
        if (url.pathname.endsWith('/submit_custom_query')) {
            return Response.json({
                colums: ['UserId', 'ItemType', 'ItemId', 'ItemName', 'DateCreated', 'PlayDuration'],
                results: [
                    ['a', 'Movie', '10', 'Movie A', '2024-01-05 00:00:00', '302'],
                    ['b', 'Movie', '11', 'Movie B', '2024-02-01 00:00:00', '304']
                ]
            })
        }
        return new Response(null, { status: 404 })
    }
    const app = await createApp({
        client: embyClient('https://test.invalid', 'test-key'),
        archive: openArchive(':memory:', 'test'), timeZone: 'UTC', secure: true
    })
    t.after(async () => {
        globalThis.fetch = realFetch
        await app.close()
    })
    async function login(username: string) {
        const res = await app.inject({
            method: 'POST', url: '/api/login', payload: { username, password: 'example' },
            headers: { 'x-wrapped': '1' }
        })
        assert.equal(res.statusCode, 200)
        assert(!res.body.includes('secret'))
        assert(res.cookies[0].httpOnly && res.cookies[0].secure)
        return '__Host-wrapped=' + res.cookies[0].value
    }
    function api(cookie: string, route: string, post = false) {
        return app.inject({
            url: '/api/' + route, method: post ? 'POST' : 'GET',
            headers: { cookie, 'x-wrapped': '1' }
        })
    }
    const owner = await login('owner')
    const a = await login('a')
    const b = await login('b')
    assert.equal((await api('', 'catalog')).statusCode, 401)
    assert.equal((await api(a, '2024/generate', true)).statusCode, 403)
    assert.equal((await api(owner, '2024/generate', true)).statusCode, 200)
    assert.equal(imageDownloads, 1)
    assert.equal((await api(a, '2024/personal/draft')).statusCode, 403)
    assert.deepEqual((await api(a, 'catalog')).json().drafts, [])
    const draft = (await api(owner, '2024/server/draft')).json()
    assert.equal(draft.report.seconds, 606)
    const cover = draft.report.months[0].favorite.cover
    assert.match(cover, /^[a-f0-9]{64}$/)
    assert.equal(draft.report.months[1].favorite.cover, undefined)
    assert.equal((await api(owner, '2024/server/draft/' + cover)).statusCode, 200)
    assert.equal((await api(a, '2024/personal/draft/' + cover)).statusCode, 403)
    assert.equal((await api(b, '2024/publish', true)).statusCode, 403)
    assert.equal((await api(owner, '2024/publish', true)).statusCode, 200)
    const mine = await api(a, '2024/personal/published?user=b')
    assert.equal(mine.json().report.seconds, 302)
    assert.equal(mine.json().report.movies.duration[0].cover, cover)
    assert(!mine.body.includes('mediaId'))
    const image = await api(a, '2024/personal/published/' + cover)
    assert.equal(image.headers['content-type'], 'image/jpeg')
    assert.match(String(image.headers['cache-control']), /no-store/)
    assert.equal((await api(b, '2024/personal/published/' + cover)).statusCode, 404)
    assert.equal((await api('', '2024/personal/published/' + cover)).statusCode, 401)
    assert.equal((await api(owner, '2024/server/draft/' + cover)).statusCode, 404)
    assert.equal((await api(owner, '2024/server/published/' + cover)).statusCode, 200)
    assert(!mine.body.includes('Movie B'))
    assert.match(String(mine.headers['cache-control']), /no-store/)
    assert.equal((await api(b, '2024/personal/published')).json().report.seconds, 304)
    assert.equal((await api(a, '2024/server/published')).statusCode, 403)
    assert.equal((await api(owner, '2024/server/published')).statusCode, 200)
    admin = false
    assert.equal((await api(owner, '2024/server/published/' + cover)).statusCode, 403)
    assert.equal(imageDownloads, 1)
    assert.equal((await api(owner, '2024/server/published')).statusCode, 403)
    assert.equal((await api(owner, '2024/generate', true)).statusCode, 403)
    await api(a, 'logout', true)
    assert.equal((await api(a, 'catalog')).statusCode, 401)
})

test('历史剧集按导出标题分组，单集 ID 相同但剧名不匹配时不套用封面', async t => {
    const realFetch = globalThis.fetch
    t.after(() => { globalThis.fetch = realFetch })
    const client = embyClient('https://example.invalid', 'test-key')
    globalThis.fetch = async input => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/Images/Primary')) {
            return new Response(Uint8Array.of(255, 216, 255, 217), { headers: { 'Content-Type': 'image/jpeg' } })
        }
        return Response.json({ Items: [
            { Id: '1', Type: 'Episode', SeriesId: '20', SeriesName: '示例' },
            { Id: '2', Type: 'Episode', SeriesId: '20', SeriesName: '示例' },
            { Id: '20', Type: 'Series', Name: '示例', ImageTags: { Primary: 'ok' } }
        ] })
    }
    const { plays } = normalize(['示例', '旧剧名'].map((name, i) => ({
        date_created: '2024-06-01T09:00:00', item_type: 'Episode', item_id: String(i + 1),
        item_name: name + ' - S01E02', user_id: 'a', play_time: 100
    })), 'UTC')
    await client.resolveMedia(plays, true)
    const archive = openArchive(':memory:', 'test')
    t.after(() => archive.close())
    await archive.generate(2024, plays, 'export', 'UTC', true, client.covers)
    const report = archive.read(2024, true, 'personal', 'a')!.report
    assert.equal(report.inferred, 2)
    assert.equal(report.works, 2)
    assert.ok(report.series.duration[0].cover)
    assert.equal(report.series.duration[1].cover, undefined)
})

test('未配置常驻密钥时，仅已核实的管理员会话可生成插件快照', async t => {
    const realFetch = globalThis.fetch
    let admin = true
    const queries: string[] = []
    globalThis.fetch = async (input, options) => {
        const route = new URL(String(input)).pathname
        if (route.endsWith('/AuthenticateByName')) {
            return Response.json({ AccessToken: 'admin-session', User: { Id: 'owner' } })
        }
        if (route.endsWith('/Users/owner')) {
            return Response.json({ Id: 'owner', Name: 'owner', Policy: { IsAdministrator: admin } })
        }
        if (route.endsWith('/submit_custom_query')) {
            queries.push(new Headers(options?.headers).get('X-Emby-Token') ?? '')
            return Response.json({ results: [
                { UserId: 'owner', ItemType: 'Movie', ItemId: '1', ItemName: 'A', DateCreated: '2025-02-01 10:00:00', PlayDuration: 60 }
            ] })
        }
        return Response.json({ Items: [] })
    }
    const app = await createApp({
        client: embyClient('http://test.invalid', ''), archive: openArchive(':memory:', 'test'),
        timeZone: 'UTC', secure: false, insecureUpstream: true
    })
    t.after(async () => {
        globalThis.fetch = realFetch
        await app.close()
    })
    const anonymous = await app.inject('/api/catalog')
    assert.equal(anonymous.statusCode, 401)
    assert.equal(anonymous.json().insecureUpstream, true)
    const login = await app.inject({
        method: 'POST', url: '/api/login', payload: { username: 'owner', password: 'test' },
        headers: { 'x-wrapped': '1' }
    })
    const headers = { 'x-wrapped': '1', cookie: 'wrapped=' + login.cookies[0].value }
    const generate = () => app.inject({ method: 'POST', url: '/api/2025/generate', headers })
    assert.equal((await generate()).statusCode, 200)
    const snapshot = await app.inject({ url: '/api/2025/personal/draft', headers })
    assert.equal(snapshot.json().source, 'plugin')
    assert.equal(snapshot.json().report.seconds, 60)
    admin = false
    assert.equal((await generate()).statusCode, 403)
    assert.deepEqual(queries, ['admin-session'])
})
