import { mkdirSync } from 'node:fs'
import { openArchive } from '../apps/server/archive.ts'
import { embyClient } from '../packages/emby/index.ts'
import { normalize } from '../packages/playback-reporting/index.ts'

const { EMBY_URL, EMBY_API_KEY, REPORT_TIMEZONE = 'Asia/Shanghai' } = process.env
const years = [...new Set(process.argv.slice(2).map(Number))]
const current = Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: REPORT_TIMEZONE }).format(new Date()))
if (!EMBY_URL || !EMBY_API_KEY) throw new Error('导入需要 EMBY_URL 和 EMBY_API_KEY')
if (!years.length || years.some(y => !Number.isInteger(y) || y < 2000 || y > current)) {
    throw new Error('请指定要导入的年份，如 2024 2025 2026')
}

mkdirSync('data', { recursive: true })
const archive = openArchive('data/reports.sqlite', EMBY_URL)
const client = embyClient(EMBY_URL, EMBY_API_KEY)
try {
    for (const year of years) {
        if (archive.years(true).includes(year) || archive.years(false).includes(year)) {
            console.log(year, '已有草稿或已发布报告，跳过')
            continue
        }
        const rows = await client.playback(year)
        const { plays, invalid } = normalize(rows, REPORT_TIMEZONE)
        if (!plays.length || plays.some(play => !play.date.startsWith(year + '-'))) {
            throw new Error(year + ' 年的播放记录为空或时间范围异常')
        }
        const seconds = plays.reduce((total, play) => total + play.seconds, 0)
        const users = new Set(plays.map(play => play.user))
        await client.resolveMedia(plays)
        await archive.generate(year, plays, 'plugin', REPORT_TIMEZONE, false, client.covers)
        const [viewer] = users
        const summary = archive.read(year, true, 'server', viewer)!.report
        const personalSeconds = [...users].reduce((sum, id) =>
            sum + archive.read(year, true, 'personal', id)!.report.seconds, 0)
        if (summary.seconds !== seconds || personalSeconds !== seconds || summary.plays !== plays.length) {
            throw new Error(year + ' 年汇总校验失败，未发布')
        }
        archive.publish(year)
        console.log({ year, valid: plays.length, invalid, users: users.size, seconds, activeDays: summary.activeDays })
    }
} finally {
    archive.close()
}
