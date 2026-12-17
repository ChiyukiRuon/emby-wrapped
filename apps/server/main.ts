import fastifyStatic from '@fastify/static'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { embyClient } from '../../packages/emby/index.ts'
import { createApp } from './app.ts'
import { openArchive } from './archive.ts'
import { generateDemo } from './demo.ts'
import type { DemoTitle } from './demo.ts'

const { EMBY_URL, EMBY_API_KEY, PLAYBACK_FILE, REPORT_TIMEZONE = 'Asia/Shanghai' } = process.env
const demo = process.env.DEMO_MODE === 'true' && !EMBY_URL && !EMBY_API_KEY && !PLAYBACK_FILE
if (!demo && !EMBY_URL) {
    throw new Error('请在 .env 中配置 EMBY_URL')
}
if (!demo) mkdirSync('data', { recursive: true })
const archive = openArchive(demo ? ':memory:' : 'data/reports.sqlite', EMBY_URL || 'demo')
const preview: DemoTitle[] | undefined = demo && process.env.PREVIEW_COVERS === 'true'
    ? JSON.parse(readFileSync('data/preview-covers.json', 'utf8'))
    : undefined
if (demo) {
    for (const year of [2025, 2026]) {
        await generateDemo(archive, year, REPORT_TIMEZONE, false, preview)
        archive.publish(year)
    }
}
const app = await createApp({
    archive, timeZone: REPORT_TIMEZONE, file: PLAYBACK_FILE, preview,
    secure: process.env.COOKIE_SECURE !== 'false',
    client: EMBY_URL ? embyClient(EMBY_URL, EMBY_API_KEY ?? '') : undefined,
    insecureUpstream: !!EMBY_URL && new URL(EMBY_URL).protocol === 'http:'
})
await app.register(fastifyStatic, { root: resolve('dist') })
for (const path of ['/:year(^[1-9][0-9]{3}$)', '/:year(^[1-9][0-9]{3}$)/']) {
    app.get(path, (_req, reply) => reply.sendFile('index.html'))
}
const host = demo ? '127.0.0.1' : process.env.HOST ?? '127.0.0.1'
const url = await app.listen({ host, port: Number(process.env.PORT || 3000) })
console.log((demo ? '演示模式（合成数据）' : 'Emby Wrapped') + ' ' + url)
