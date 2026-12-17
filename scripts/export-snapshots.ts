import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { zipSync } from 'fflate'
import { accountKey } from '../packages/playback-reporting/index.ts'
import type { Snapshot } from '../packages/report-sdk/index.ts'
import { featuredWorks, summarize } from '../packages/statistics/index.ts'

const server = process.env.EMBY_URL
if (!server) throw new Error('需要旧版 EMBY_URL 来选择对应的服务器')
const directory = 'data/plugin-export/reports'
const db = new DatabaseSync('data/reports.sqlite', { readOnly: true })
try {
    const reports = db.prepare('SELECT year, draft, viewer, payload FROM reports WHERE server = ?').all(server)
    const images = db.prepare('SELECT jpeg FROM covers WHERE server = ? AND year = ? AND draft = ? AND digest = ?')
    if (!reports.length) throw new Error('没有找到与 EMBY_URL 匹配的快照')
    mkdirSync(directory, { recursive: true })
    for (const [name, group] of Map.groupBy(reports, row => row.year + (row.draft ? '.draft' : '.published'))) {
        const path = directory + '/' + name
        if (existsSync(path)) {
            console.log('跳过已导出的快照', name)
            continue
        }
        const files: Record<string, Uint8Array> = {}
        for (const row of group) {
            const id = accountKey(String(row.viewer))
            const snapshot: Snapshot = JSON.parse(String(row.payload))
            if ((id && !/^[0-9a-f]{32}$/.test(id)) || files[id || 'server'] ||
                snapshot.version !== 1 || snapshot.year !== row.year ||
                snapshot.report.scope !== (id ? 'personal' : 'server')) throw new Error('快照版本、账号或视角异常')
            if (!id) {
                files.empty = Buffer.from(JSON.stringify({
                    ...snapshot, previous: undefined, report: summarize([], 'personal')
                }))
            }
            files[id || 'server'] = Buffer.from(String(row.payload))
            for (const { cover } of featuredWorks(snapshot.report)) {
                if (!cover || files[cover]) continue
                const jpeg = images.get(server, row.year, row.draft, cover)?.jpeg
                if (!(jpeg instanceof Uint8Array) || createHash('sha256').update(jpeg).digest('hex') !== cover) {
                    throw new Error('归档封面缺失或损坏')
                }
                files[cover] = jpeg
            }
        }
        if (!files.server) throw new Error('缺少服务器报告')
        writeFileSync(path, zipSync(files, { level: 1 }), { flag: 'wx', mode: 0o600 })
        console.log('已导出', path, group.length, '份报告')
    }
} finally {
    db.close()
}
