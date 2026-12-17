import { execSync } from 'node:child_process'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'

const database = process.argv[2]
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(database ?? '')) {
    throw new Error('用法：pnpm import:d1 <数据库名称>')
}

// Only project the fields used in reports. Never export IP, device or remarks.
const rows: Record<string, unknown>[] = []
let cursor = 0
while (true) {
    const sql = 'SELECT row_id,date_created,user_id,item_id,item_type,item_name,play_method,play_platform,play_time ' +
        'FROM playback WHERE row_id > ' + cursor + ' ORDER BY row_id LIMIT 1000'
    const output = execSync('wrangler d1 execute ' + database + ' --remote --json --command "' + sql + '"', {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'inherit']
    })
    const [result] = JSON.parse(output)
    if (!result.success || !Array.isArray(result.results)) throw new Error('D1 查询失败')
    rows.push(...result.results)
    if (result.results.length < 1000) break
    const last = Number(rows.at(-1)?.row_id)
    if (!Number.isSafeInteger(last) || last <= cursor) throw new Error('无效的 D1 分页位置')
    cursor = last
}

if (!rows.length) throw new Error('导出结果为空，保留已有数据')
mkdirSync('data', { recursive: true })
writeFileSync('data/playback.tmp', JSON.stringify(rows), { mode: 0o600 })
renameSync('data/playback.tmp', 'data/playback.json')
console.log('已导入 ' + rows.length + ' 条播放记录到 data/playback.json')
