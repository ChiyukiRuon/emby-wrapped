import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize, decodeRows } from '../packages/playback-reporting/index.ts'
import { aggregate, featuredWorks } from '../packages/statistics/index.ts'
import { openArchive } from '../apps/server/archive.ts'

const record = {
    date_created: '2024-12-31T23:59:57', user_id: 'one', item_id: '100', item_type: 'Episode',
    item_name: '示例剧 - S02E03 - 山间', play_time: 60, play_platform: 'Web', play_method: 'Transcode (v:h264 a:aac)'
}

test('D1 和插件两种字段及时间格式产生同样的播放记录', () => {
    const plugin = decodeRows({
        colums: ['DateCreated', 'UserId', 'ItemId', 'ItemType', 'ItemName', 'PlayDuration', 'ClientName', 'PlaybackMethod'],
        results: [['2024-12-31 23:59:57.3212659', 'one', '100', 'Episode', record.item_name, '60', 'Web', record.play_method]]
    })
    const d1 = decodeRows([{ results: [record] }])
    assert.deepEqual(normalize(plugin, 'UTC'), normalize(d1, 'UTC'))
    assert.throws(() => decodeRows({ colums: ['x'], results: [[]] }))
    assert.throws(() => decodeRows({ results: [], message: 'SQL error' }))
})

test('时区、跨年、非法日期、零时长和非视频', () => {
    const { plays, ignored, invalid } = normalize([
        record, { ...record, date_created: '2024-12-31T16:05:00Z' },
        { ...record, date_created: '2024-02-30 00:00:00' },
        { ...record, item_type: 'Audio' }, { ...record, play_time: 0 },
        { ...record, play_time: -1 }, { ...record, user_id: null }
    ], 'Asia/Shanghai')
    assert.deepEqual(plays.map(p => p.date), ['2024-12-31T23:59:57', '2025-01-01T00:05:00'])
    assert.equal(invalid, 4)
    assert.equal(ignored, 1)
})

test('按账号和系列去重，两种榜单独立，未知转码不进入分母', () => {
    const { plays } = normalize([
        record,
        { ...record, item_id: '200', item_name: '示例剧 - S02E04', play_method: 'DirectStream' },
        { ...record, user_id: 'two', play_method: '' },
        { ...record, date_created: '2024-12-30 01:00:00', item_name: '独播 - S01E01', play_time: 1000 },
        { ...record, item_name: '已下架', play_method: 'Unknown' }
    ], 'UTC')
    const { server, personal } = aggregate(plays)
    assert.equal(server.seconds, 1240)
    assert.equal(server.longest, 2)
    assert.equal(server.activeDays, 2)
    assert.equal(server.missing, 1)
    assert.equal(server.series.audience[0].title, '示例剧')
    assert.equal(server.series.audience[0].audience, 2)
    assert.equal(server.series.duration[0].title, '独播')
    assert.equal(server.months[11].favorite?.title, '独播')
    assert.equal(server.months[11].favorite?.seconds, 1000)
    assert.equal(personal.get('two')?.months[11].favorite?.title, '示例剧')
    assert.equal(server.transcodeRate, 2 / 3)
    assert.equal(server.months[11].users, 2)
    assert.equal(personal.get('two')?.seconds, 60)
    assert.equal(server.first, undefined)
    assert.equal(server.peakHour, 23)
})

test('背景补充最多 12 部当前账号的作品，不改变榜单，也兼容旧快照', () => {
    const { plays } = normalize(Array.from({ length: 24 }, (_, i) => ({
        ...record, item_id: String(i + 1), item_type: 'Movie', item_name: '电影' + i,
        user_id: i === 0 ? 'other' : 'one', play_time: 1000 - i
    })), 'UTC')
    const report = aggregate(plays).personal.get('one')!
    assert.equal(report.movies.duration.length, 5)
    assert.equal(report.background.length, 12)
    assert.equal(new Set(featuredWorks(report).map(work => work.mediaId)).size, 17)
    assert(!featuredWorks(report).some(work => work.mediaId === '1'))
    assert.equal(new Set(featuredWorks({ ...report, background: undefined }).map(work => work.mediaId)).size, 5)
})

test('发布原子切换，空数据或无草稿发布不会破坏历史报告', async t => {
    const db = openArchive(':memory:', 'test')
    t.after(() => db.close())
    const { plays } = normalize([record], 'UTC')
    await db.generate(2024, plays, 'export', 'UTC')
    assert.equal(db.read(2024, false, 'personal', 'one'), undefined)
    db.publish(2024)
    assert.throws(() => db.publish(2024))
    await assert.rejects(db.generate(2024, [], 'plugin', 'UTC'))
    await db.generate(2024, [...plays, ...plays], 'plugin', 'UTC')
    assert.equal(db.read(2024, false, 'personal', 'one')?.report.seconds, 60)
    assert.equal(db.read(2024, true, 'server', 'one')?.report.seconds, 120)
    assert.equal(db.read(2024, true, 'personal', 'absent')?.report.plays, 0)
    db.publish(2024)
    assert.equal(db.read(2024, false, 'personal', 'one')?.report.seconds, 120)
})

test('同比只在完整且口径一致的服务器快照中提供', async t => {
    const db = openArchive(':memory:', 'test')
    t.after(() => db.close())
    const { plays } = normalize([record, { ...record, date_created: '2025-01-09 19:00:00' }], 'UTC')
    await db.generate(2024, plays, 'export', 'UTC', true)
    db.publish(2024)
    await db.generate(2025, plays, 'export', 'UTC')
    assert.equal(db.read(2025, true, 'server', 'one')?.previous, undefined)
    await db.generate(2025, plays, 'plugin', 'UTC', true)
    assert.equal(db.read(2025, true, 'server', 'one')?.previous, undefined)
    await db.generate(2025, plays, 'export', 'UTC', true)
    assert.deepEqual(db.read(2025, true, 'server', 'one')?.previous, { seconds: 60, users: 1 })
    assert.equal(db.read(2025, true, 'personal', 'one')?.previous, undefined)
})
