import { useEffect, useState } from 'react'
import { Activity, CalendarDays, ChartNoAxesColumn, ChevronRight, Clock3, Film, MonitorPlay, Play, Share2, Sparkles, Trophy, Users } from 'lucide-react'
import type { ReportProps } from '../../packages/report-sdk/index.ts'
import { featuredWorks } from '../../packages/statistics/index.ts'
import type { Rank, Summary } from '../../packages/statistics/index.ts'
import { Backdrop, Detail, Reel, Surround } from './artwork.tsx'
import type { Artwork } from './artwork.tsx'
import { Poster } from './poster.tsx'
import { Pages } from './pages.tsx'

function duration(s: number) {
    if (s < 60) return s + ' 秒'
    if (s < 3600) return Math.floor(s / 60) + ' 分钟'
    return (s / 3600).toFixed(1) + ' 小时'
}

function calendar(value: string) {
    return Number(value.slice(5, 7)) + ' 月 ' + Number(value.slice(8, 10)) + ' 日'
}

function change(value: number, previous: number) {
    if (!previous) return '+' + value
    const diff = (value / previous - 1) * 100
    return (diff > 0 ? '+' : '') + diff.toFixed(1) + '%'
}

type Interactive = { report: Summary, art: Artwork, focus: (work?: Rank) => void }

function Timeline({ report, art, focus }: Interactive) {
    const [users, setUsers] = useState(false)
    const data = report.months.map(m => users ? m.users : m.seconds)
    const max = Math.max(...data)
    const best = data.indexOf(max)
    const [selected, setSelected] = useState<number>()
    const index = selected ?? best
    const favorite = report.months[index].favorite
    useEffect(() => focus(favorite), [favorite, focus])
    const fmt = (n: number) => users ? n + ' 个账号' : duration(n)
    return <section className="timeline">
        <Backdrop src={art.src(favorite)}/>
        <div className="row">
            <h2><ChartNoAxesColumn/>观看日历</h2>
            {report.scope === 'server' && <button onClick={() => {
                setUsers(!users)
                setSelected(undefined)
            }}>{users ? '看播放时长' : '看活跃账号'}</button>}
        </div>
        <p className="insight"><b>{index + 1} 月</b> {users ? '活跃账号' : '累计观看'} <b>{fmt(data[index])}</b>
            {index === best && <small>全年最高</small>}</p>
        <div className="bars">{data.map((value, i) => <button key={i}
            aria-label={(i + 1) + ' 月 ' + fmt(value)} aria-pressed={index === i}
            onClick={() => setSelected(i === selected ? undefined : i)}>
            <span style={{ height: Math.max(1, value / max * 82) + '%', animationDelay: 100 + i * 25 + 'ms' }}/>
            {i + 1}
        </button>)}</div>
        {favorite && <button className="favorite" onClick={() => art.open(favorite, (index + 1) + ' 月')}>
            {art.src(favorite) && <img src={art.src(favorite)} alt=""/>}
            <span><small>本月看得最久 · {duration(favorite.seconds)}</small>{favorite.title}</span>
            <ChevronRight/>
        </button>}
        <p className="foot"><CalendarDays/>最忙的一天是 {calendar(report.busiest.day)}，共观看 {duration(report.busiest.seconds)}</p>
    </section>
}

function Ranking({ report, art, focus }: Interactive) {
    const [movie, setMovie] = useState(report.movies.duration.length > 0)
    const [audience, setAudience] = useState(report.scope === 'server')
    const list = (movie ? report.movies : report.series)[audience ? 'audience' : 'duration']
    const [picked, setPicked] = useState<Rank>()
    const selected = picked && list.includes(picked) ? picked : list[0]
    useEffect(() => focus(selected), [selected, focus])
    return <section className="ranking">
        <Backdrop src={art.src(selected)}/>
        <div className="row">
            <h2><Trophy/>年度片单</h2>
            <div className="tabs">
                <button aria-pressed={movie} onClick={() => setMovie(true)}>电影</button>
                <button aria-pressed={!movie} onClick={() => setMovie(false)}>剧集</button>
            </div>
        </div>
        {report.scope === 'server' && <div className="sort">
            <button aria-pressed={audience} onClick={() => setAudience(true)}>按观看账号数</button>
            <button aria-pressed={!audience} onClick={() => setAudience(false)}>按累计时长</button>
        </div>}
        <ol>{list.map((item, i) => <li key={i} style={{ animationDelay: 100 + i * 55 + 'ms' }}>
            <button className={selected === item ? 'chosen' : ''} onFocus={() => setPicked(item)}
                onPointerEnter={e => { if (e.pointerType === 'mouse') setPicked(item) }}
                onClick={() => { setPicked(item); art.open({ ...item, movie }) }}>
                <b>0{i + 1}</b>
                {art.src(item) && <img src={art.src(item)} alt=""/>}
                <span title={item.title}>{item.title}</span>
                <small>{audience ? item.audience + ' 个账号' : duration(item.seconds)}</small>
                <ChevronRight/>
            </button>
        </li>)}</ol>
        {!list.length && <p>没有可排名的{movie ? '电影' : '剧集'}</p>}
        {report.scope === 'personal' && list.length > 0 && <small>按累计观看时长排列，榜首共播放 {list[0].plays} 次</small>}
    </section>
}

function ReportSwitch({ snapshot, switchReport, serverReportUrl }: ReportProps) {
    if (!switchReport) return null
    const title = snapshot.report.scope === 'server' ? '查看我的个人年度报告' : '查看服务器年度报告'
    const label = <>{title}<ChevronRight aria-hidden="true"/></>
    if (!serverReportUrl) return <button className="reportLink" onClick={switchReport}>{label}</button>
    return <a className="reportLink" href={serverReportUrl} onClick={event => {
        event.preventDefault()
        switchReport()
    }}>{label}</a>
}

export function Report(props: ReportProps) {
    const { snapshot, draft } = props
    const { report: r, year, created, timeZone } = snapshot
    const personal = r.scope === 'personal'
    const [poster, setPoster] = useState(false)
    const [page, setPage] = useState(0)
    const [index, setIndex] = useState(0)
    const [paused, pause] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
    const [monthly, setMonthly] = useState<Rank>()
    const [ranked, setRanked] = useState<Rank>()
    const [detail, setDetail] = useState<{ item: Rank, period: string }>()
    const [failed, setFailed] = useState<string[]>([])
    const prefix = '/api/' + year + '/' + r.scope + '/' + (draft ? 'draft' : 'published') + '/'
    const art: Artwork = {
        src: item => item?.cover && !failed.includes(item.cover)
            ? snapshot.covers ? snapshot.covers[item.cover] : prefix + item.cover
            : undefined,
        open: (item, period = year + ' 年') => setDetail({ item, period })
    }
    const annual = [...r.movies.duration, ...r.series.duration, ...r.movies.audience, ...r.series.audience]
        .sort((a, b) => b.seconds - a.seconds)
    const gallery = [...new Map(annual.filter(w => art.src(w)).map(w => [w.cover, w])).values()]
    const wall = [...new Set(featuredWorks(r).map(art.src).filter(src => src !== undefined))]
    const current = index % (gallery.length || 1)
    const main = gallery[current]
    const highlighted = [main, monthly, ranked, gallery[1], gallery[2]][page] ?? main
    const stopped = paused || !!detail || poster
    useEffect(() => {
        if (stopped || page !== 0 || gallery.length < 2) return
        const timer = window.setInterval(() => {
            if (!document.hidden) setIndex(i => (i + 1) % gallery.length)
        }, 3500)
        return () => window.clearInterval(timer)
    }, [stopped, page, gallery.length])
    useEffect(() => {
        const handle = (event: Event) => {
            if (!(event.target instanceof HTMLImageElement)) return
            const path = event.target.getAttribute('src')
            if (path?.startsWith(prefix)) {
                const id = path.slice(prefix.length)
                setFailed(ids => ids.includes(id) ? ids : [...ids, id])
            }
        }
        document.addEventListener('error', handle, true)
        return () => document.removeEventListener('error', handle, true)
    }, [prefix])
    if (!r.plays) return <div className="empty">
        <Film/><h2>这一年没有找到有效的观看记录</h2><p>当前报告只统计电影和剧集。</p>
        <ReportSwitch {...props}/>
    </div>
    const hour = r.peakHour
    const mood = hour < 6 ? '午夜放映员' : hour < 12 ? '晨间观看家' : hour < 18 ? '午后漫游者' : '夜场常客'
    const overview = <section className={'hero' + (main ? ' illustrated' : '')}>
        <Backdrop src={art.src(main)}/>
        <div className="heroCopy">
            <div className="eyebrow"><span/> {year} &nbsp;·&nbsp; YEAR IN REVIEW</div>
            <h1>{personal ? '这一年，你看了' : '这一年，全服看了'}</h1>
            <div className="time">
                <strong>{Math.floor(r.seconds / 3600).toLocaleString('zh-CN')}</strong> 小时
                <strong>{Math.floor(r.seconds / 60) % 60}</strong> 分钟
            </div>
            {personal ? <button className="primary" onClick={() => setPoster(true)}><Share2/>分享年度海报</button> :
                <p className="private"><Users/>{snapshot.previous
                    ? '同比时长 ' + change(r.seconds, snapshot.previous.seconds) + ' · 活跃账号 ' + change(r.users, snapshot.previous.users)
                    : '来自 ' + r.users + ' 个活跃账号 · 仅管理员可见'}</p>}
        </div>
        {main && <Reel items={gallery} art={art} index={current} select={setIndex} paused={paused} pause={pause}/>}
        <div className="metrics">
            <div><CalendarDays/><span>观看天数</span><b>{r.activeDays} <small>天</small></b></div>
            <div><Play/><span>播放次数</span><b>{r.plays.toLocaleString()} <small>次</small></b></div>
            <div><Film/><span>电影与剧集</span><b>{r.works} <small>部</small></b></div>
            <div>{personal ? <Sparkles/> : <Users/>}<span>{personal ? '最长连续观看' : '活跃账号'}</span>
                <b>{personal ? r.longest : r.users} <small>{personal ? '天' : '个'}</small></b>
            </div>
        </div>
    </section>
    const hours = <section className="habits">
        <Backdrop src={art.src(gallery[1] ?? main)}/>
        <h2><Clock3/>观看时段</h2>
        <p className="insight">{personal && <b>{mood} · </b>}最常在 <b>{hour} 时</b> 开始播放</p>
        <div className="hours">{r.hours.map((value, i) =>
            <span key={i} title={i + ' 时 · ' + value + ' 次'}
                style={{ opacity: 0.13 + 0.87 * value / r.hours[hour], animationDelay: 100 + i * 14 + 'ms' }}/>)}</div>
        <div className="row"><small>00:00</small><small>06:00</small><small>12:00</small><small>18:00</small><small>24:00</small></div>
        {personal && <p className="foot"><Activity/>{calendar(r.from!)}，从《{r.first}》开始</p>}
    </section>
    const playback = <section className="playback">
        <Backdrop src={art.src(gallery[2] ?? main)}/>
        <h2><MonitorPlay/>播放设备与方式</h2>
        <ol>{r.clients.map(([name, n], i) =>
            <li key={name} style={{ animationDelay: 100 + i * 55 + 'ms' }}><span>{name}</span><small>{n} 次</small></li>)}</ol>
        <small>转码占比 {r.transcodeRate === null ? '暂无数据' : (r.transcodeRate * 100).toFixed(1) + '%'} · 未知方式 {r.unknown} 次</small>
        <footer>
            <p>统计范围: {year} {calendar(r.from!)} 至 {calendar(r.through!)}</p>
            <p>按播放开始时间统计电影与剧集，续播另计。{r.inferred} 条记录按标题归并剧集，{r.missing} 条无法归类，仅计入总量。</p>
            <ReportSwitch {...props}/>
        </footer>
    </section>
    return <>
        {wall.length > 0 && <Surround current={art.src(highlighted) ?? wall[0]} images={wall}
            paused={stopped || page !== 0 || gallery.length < 2}/>}
        <Pages onPage={setPage} chapters={[
            { title: '年度总览', content: overview },
            { title: '观看日历', content: <Timeline report={r} art={art} focus={setMonthly}/> },
            { title: '年度片单', content: <Ranking report={r} art={art} focus={setRanked}/> },
            { title: '观看时段', content: hours },
            { title: '播放设备', content: playback }
        ]}/>
        {detail && <Detail selection={detail} server={!personal} src={art.src(detail.item)} close={() => setDetail(undefined)}/>}
        {poster && personal && <Poster snapshot={snapshot} mood={mood} close={() => setPoster(false)}/>}
    </>
}
