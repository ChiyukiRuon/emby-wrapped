import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { aggregate, featuredWorks, summarize } from '../../packages/statistics/index.ts'
import type { Rank, Scope } from '../../packages/statistics/index.ts'
import type { Play } from '../../packages/playback-reporting/index.ts'
import type { Snapshot } from '../../packages/report-sdk/index.ts'

export type CoverSource = (works: Rank[]) => Promise<Map<string, Buffer>>

export function openArchive(file: string, server: string) {
    const db = new DatabaseSync(file)
    db.exec(`CREATE TABLE IF NOT EXISTS reports (
        server TEXT, year INTEGER, draft INTEGER, viewer TEXT, payload TEXT,
        PRIMARY KEY (server, year, draft, viewer)
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS covers (
        server TEXT, year INTEGER, draft INTEGER, digest TEXT, jpeg BLOB,
        PRIMARY KEY (server, year, draft, digest)
    )`)
    function transaction(fn: () => void) {
        db.exec('BEGIN IMMEDIATE')
        try {
            fn()
            db.exec('COMMIT')
        } catch (error) {
            db.exec('ROLLBACK')
            throw error
        }
    }
    return {
        close: () => db.close(),
        years(draft: boolean) {
            return db.prepare('SELECT year FROM reports WHERE server=? AND draft=? AND viewer=? ORDER BY year DESC')
                .all(server, Number(draft), '').map(row => Number(row.year))
        },
        async generate(year: number, plays: Play[], source: Snapshot['source'], timeZone: string, complete = false, fetchCovers?: CoverSource) {
            const selected = plays.filter(p => p.date.startsWith(year + '-'))
            if (!selected.length) throw new Error('该年度没有有效记录')
            const { server: summary, personal } = aggregate(selected)
            const works = [...new Set([summary, ...personal.values()].flatMap(featuredWorks))]
            const images = await fetchCovers?.(works)
            const hashes = new Map<string, string>()
            for (const [id, bytes] of images ?? []) {
                hashes.set(id, createHash('sha256').update(bytes).digest('hex'))
            }
            for (const work of works) {
                if (work.mediaId) work.cover = hashes.get(work.mediaId)
                delete work.mediaId
            }
            const meta = { year, source, timeZone, created: new Date().toISOString(), version: 1, complete }
            const last = db.prepare("SELECT payload FROM reports WHERE server=? AND year=? AND draft=0 AND viewer=''")
                .get(server, year - 1)
            const prior: Snapshot | undefined = last && JSON.parse(String(last.payload))
            const comparable = complete && prior?.complete && prior.timeZone === timeZone &&
                prior.version === meta.version && prior.source === source
            const previous = comparable ? { seconds: prior.report.seconds, users: prior.report.users } : undefined
            transaction(() => {
                db.prepare('DELETE FROM covers WHERE server=? AND year=? AND draft=1').run(server, year)
                const store = db.prepare('INSERT OR IGNORE INTO covers VALUES (?,?,1,?,?)')
                for (const [id, bytes] of images ?? []) store.run(server, year, hashes.get(id)!, bytes)
                db.prepare('DELETE FROM reports WHERE server=? AND year=? AND draft=1').run(server, year)
                const insert = db.prepare('INSERT INTO reports VALUES (?,?,1,?,?)')
                for (const [viewer, report] of personal) {
                    insert.run(server, year, viewer, JSON.stringify({ ...meta, report }))
                }
                insert.run(server, year, '', JSON.stringify({ ...meta, report: summary, previous }))
            })
        },
        publish(year: number) {
            transaction(() => {
                db.prepare('DELETE FROM reports WHERE server=? AND year=? AND draft=0').run(server, year)
                const { changes } = db.prepare('UPDATE reports SET draft=0 WHERE server=? AND year=? AND draft=1')
                    .run(server, year)
                if (!changes) throw new Error('没有待发布的草稿')
                db.prepare('DELETE FROM covers WHERE server=? AND year=? AND draft=0').run(server, year)
                db.prepare('UPDATE covers SET draft=0 WHERE server=? AND year=? AND draft=1').run(server, year)
            })
        },
        cover(snapshot: Snapshot, draft: boolean, digest: string) {
            if (!featuredWorks(snapshot.report).some(work => work.cover === digest)) return
            const row = db.prepare('SELECT jpeg FROM covers WHERE server=? AND year=? AND draft=? AND digest=?')
                .get(server, snapshot.year, Number(draft), digest)
            if (row?.jpeg instanceof Uint8Array) return Buffer.from(row.jpeg)
        },
        read(year: number, draft: boolean, scope: Scope, user: string): Snapshot | undefined {
            if (!user) throw new Error('缺少账号')
            const get = db.prepare('SELECT payload FROM reports WHERE server=? AND year=? AND draft=? AND viewer=?')
            const row = get.get(server, year, Number(draft), scope === 'server' ? '' : user)
            if (row) return JSON.parse(String(row.payload))
            if (scope === 'personal') {
                const meta = get.get(server, year, Number(draft), '')
                if (meta) return { ...JSON.parse(String(meta.payload)), previous: undefined, report: summarize([], 'personal') }
            }
        }
    }
}
