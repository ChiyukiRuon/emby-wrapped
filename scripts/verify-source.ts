import { readFileSync } from 'node:fs'
import { embyClient } from '../packages/emby/index.ts'
import { decodeRows, normalize } from '../packages/playback-reporting/index.ts'
import { aggregate } from '../packages/statistics/index.ts'

const { EMBY_URL, EMBY_API_KEY, REPORT_TIMEZONE = 'Asia/Shanghai' } = process.env
const year = Number(process.argv[2])
const client = EMBY_URL && EMBY_API_KEY ? embyClient(EMBY_URL, EMBY_API_KEY) : null
const rows = client
    ? await client.playback(year)
    : decodeRows(JSON.parse(readFileSync('data/playback.json', 'utf8')))
const { plays, ignored, invalid } = normalize(rows, REPORT_TIMEZONE)
if (client) await client.resolveMedia(plays)
const { server, personal } = aggregate(plays.filter(p => Number(p.date.slice(0, 4)) === year))
if (!server.plays || server.seconds !== [...personal.values()].reduce((sum, p) => sum + p.seconds, 0)) {
    throw new Error('统计校验失败')
}
const { seconds, activeDays, users, missing, inferred } = server
console.log({ year, rows: rows.length, valid: server.plays, ignored, invalid, seconds, activeDays, users, missing, inferred })
