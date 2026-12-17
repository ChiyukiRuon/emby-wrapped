import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Unauthorized } from '../../packages/emby/index.ts'
import type { Auth, Identity, embyClient } from '../../packages/emby/index.ts'
import { decodeRows, normalize } from '../../packages/playback-reporting/index.ts'
import type { openArchive } from './archive.ts'
import { generateDemo } from './demo.ts'
import type { DemoTitle } from './demo.ts'

type Options = {
    archive: ReturnType<typeof openArchive>
    client?: ReturnType<typeof embyClient>
    secure: boolean
    timeZone: string
    file?: string
    preview?: DemoTitle[]
    insecureUpstream?: boolean
}

export async function createApp({ archive, client, timeZone, file, secure, preview, insecureUpstream }: Options) {
    const app = Fastify({ bodyLimit: 8192 })
    const now = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone })
    const sessions = new Map<string, { auth: Auth, expires: number }>()
    const demo = !client
    const cookieName = secure ? '__Host-wrapped' : 'wrapped'
    const active = new Set<number>()
    const currentYear = () => Number(now.format(new Date()))

    await app.register(cookie)
    await app.register(rateLimit, { global: false })
    app.addHook('onClose', async () => archive.close())
    app.addHook('onRequest', async (req, reply) => {
        reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        reply.header('X-Content-Type-Options', 'nosniff')
        if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'private, no-store')
        if (req.method === 'POST' && req.headers['x-wrapped'] !== '1') return reply.code(403).send()
    })
    app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
        if (error instanceof Unauthorized) {
            sessions.delete(req.cookies[cookieName] ?? '')
            return reply.code(401).send({ error: '请检查账号密码或重新登录', insecureUpstream })
        }
        if (error.statusCode === 429) return reply.code(429).send({ error: '尝试过于频繁，请稍后再试' })
        return reply.code(502).send({ error: '请求失败，请检查 Emby 连接和数据源配置' })
    })

    app.post('/api/login', { config: { rateLimit: { max: 8, timeWindow: 60000 } } }, async (req, reply) => {
        if (!client) return reply.code(404).send()
        const { username, password } = (req.body ?? {}) as Record<string, unknown>
        if (typeof username !== 'string' || !username.trim() || typeof password !== 'string') {
            return reply.code(400).send({ error: '请输入 Emby 账号' })
        }
        const auth = await client.login(username.trim(), password)
        const sid = randomBytes(32).toString('hex')
        for (const [id, session] of sessions) if (session.expires <= Date.now()) sessions.delete(id)
        sessions.set(sid, { auth, expires: Date.now() + 86400000 })
        reply.setCookie(cookieName, sid, { httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: 86400 })
        return { ok: true }
    })

    app.post('/api/logout', async (req, reply) => {
        const sid = req.cookies[cookieName] ?? ''
        const session = sessions.get(sid)
        sessions.delete(sid)
        reply.clearCookie(cookieName, { path: '/', secure })
        if (session && client) await client.logout(session.auth).catch(() => {})
        return { ok: true }
    })

    await app.register(async api => {
        const identities = new WeakMap<object, Identity>()
        api.addHook('preHandler', async req => {
            if (!client) {
                identities.set(req, { user: '0', name: '演示账号', admin: true })
                return
            }
            const session = sessions.get(req.cookies[cookieName] ?? '')
            if (!session || session.expires <= Date.now()) throw new Unauthorized()
            identities.set(req, await client.me(session.auth))
        })
        api.get('/catalog', async req => {
            const { name, admin } = identities.get(req)!
            return {
                name, admin, demo, currentYear: currentYear(),
                published: archive.years(false), drafts: admin ? archive.years(true) : []
            }
        })
        api.get<{ Params: { year: string, scope: string, state: string, cover?: string } }>('/:year/:scope/:state/:cover?', async (req, reply) => {
            const { year, scope, state, cover } = req.params
            const { admin, user } = identities.get(req)!
            if ((scope !== 'personal' && scope !== 'server') || !['draft', 'published'].includes(state)) {
                return reply.code(404).send()
            }
            if (!admin && (scope === 'server' || state === 'draft')) return reply.code(403).send()
            const snapshot = archive.read(Number(year), state === 'draft', scope, user)
            if (!snapshot) return reply.code(404).send()
            if (cover) {
                const image = archive.cover(snapshot, state === 'draft', cover)
                if (!image) return reply.code(404).send()
                return reply.type('image/jpeg').send(image)
            }
            return snapshot
        })
        api.post<{ Params: { year: string, action: string }, Body: { complete?: boolean } }>('/:year/:action', async (req, reply) => {
            if (!identities.get(req)!.admin) return reply.code(403).send()
            const year = Number(req.params.year)
            if (!Number.isInteger(year) || year < 2000 || year > currentYear()) return reply.code(400).send()
            if (active.has(year)) return reply.code(409).send({ error: '该年度正在生成中' })
            if (req.params.action === 'publish') {
                if (!archive.years(true).includes(year)) return reply.code(409).send({ error: '请先生成草稿' })
                archive.publish(year)
                return { ok: true }
            }
            if (req.params.action !== 'generate') return reply.code(404).send()
            const complete = year < currentYear() && req.body?.complete === true
            active.add(year)
            try {
                if (!client) await generateDemo(archive, year, timeZone, complete, preview)
                else {
                    // The preHandler has just verified the current user's admin role.
                    const session = sessions.get(req.cookies[cookieName] ?? '')
                    if (!session) throw new Unauthorized()
                    const source = file ? client : client.withAdminSession(session.auth)
                    const rows = file ? decodeRows(JSON.parse(await readFile(file, 'utf8'))) : await source.playback(year)
                    const plays = normalize(rows, timeZone).plays.filter(p => p.date.startsWith(year + '-'))
                    if (!plays.length) {
                        return reply.code(422).send({ error: '所选年份没有有效的电影或剧集记录' })
                    }
                    await source.resolveMedia(plays, !!file).catch(() => {
                        app.log.warn('无法补全媒体信息，改用播放记录中的 ID 和标题')
                    })
                    await archive.generate(year, plays, file ? 'export' : 'plugin', timeZone, complete, source.covers)
                }
                return { ok: true }
            } finally {
                active.delete(year)
            }
        })
    }, { prefix: '/api' })
    return app
}
