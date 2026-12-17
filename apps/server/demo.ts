import type { Play } from '../../packages/playback-reporting/index.ts'
import type { openArchive } from './archive.ts'

export type DemoTitle = { movie: boolean, title: string, jpeg: string }

export function generateDemo(archive: ReturnType<typeof openArchive>, year: number, timeZone: string, complete = false, catalog?: DemoTitle[]) {
    const plays = demoPlays(year, catalog)
    return archive.generate(year, plays, 'demo', timeZone, complete, async () =>
        new Map(catalog?.map(t => [(t.movie ? 'movie:' : 'series:') + t.title, Buffer.from(t.jpeg, 'base64')])))
}

function demoPlays(year: number, catalog?: DemoTitle[]) {
    const movies = catalog?.filter(t => t.movie).map(t => t.title) ?? ['星际穿越', '花样年华', '千与千寻', '机器人总动员', '海上钢琴师', '疯狂动物城', '爱乐之城']
    const shows = catalog?.filter(t => !t.movie).map(t => t.title) ?? ['漫长的季节', '宇宙时空之旅', '风骚律师', '熊家餐馆', '去有风的地方']
    const plays: Play[] = []
    const pad = (v: number) => String(v).padStart(2, '0')
    let n = year
    const rand = (max: number) => {
        n = n * 16807 % 2147483647
        return n % max
    }
    for (let user = 0; user < 12; user++) {
        const counts = [21, 14, 27, 17, 24, 37, 30, 49, 18, 25, 32, 21]
        counts.forEach((count, month) => {
            const total = user === 0 ? count : rand(count + 4)
            for (let i = 0; i < total; i++) {
                const movie = rand(5) === 0
                const pool = movie ? movies : shows
                const title = pool[rand(pool.length)]
                const hour = rand(3) ? 19 + rand(5) : rand(24)
                plays.push({
                    date: year + '-' + pad(month + 1) + '-' + pad(1 + rand(28)) + 'T' + pad(hour) + ':00:00',
                    user: String(user), kind: movie ? 'Movie' : 'Episode', id: 'movie:' + title, title,
                    series: title, seriesId: 'series:' + title, seconds: movie ? 4800 + rand(3000) : 1300 + rand(1300),
                    method: rand(5) ? 'DirectPlay' : 'Transcode',
                    client: ['Emby for iOS', 'Emby Theater', 'Emby Web', 'Emby Web'][rand(4)]
                })
            }
        })
    }
    return plays
}
