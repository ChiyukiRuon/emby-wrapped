/// <reference types="vite/client" />
import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import { Aperture, ChevronDown, Clapperboard, LogOut, Server, Settings2, UserRound, X } from 'lucide-react'
import type { Catalog, ReportProps, Snapshot } from '../../packages/report-sdk/index.ts'
import type { Scope } from '../../packages/statistics/index.ts'
import { reportPath, reportRoute } from './routes.ts'

type Portal = {
    api: <T>(route: string, body?: object) => Promise<T>
    Report: ComponentType<ReportProps>
}

// The standalone preview has its own controls. Strip them from the embedded report at build time.
const plugin = import.meta.env.MODE === 'emby-plugin'

function Brand() {
    return <strong className="brand"><Aperture size={30} strokeWidth={2.4}/>Emby <span>Wrapped</span></strong>
}

function defaultYear(catalog: Catalog) {
    return catalog.published[0] ?? catalog.drafts[0] ?? catalog.currentYear
}

export function App({ api, Report }: Portal) {
    const [catalog, setCatalog] = useState<Catalog | null>()
    const [year, setYear] = useState(0)
    const [scope, setScope] = useState<Scope>('personal')
    const [loaded, setLoaded] = useState<{ snapshot: Snapshot, draft: boolean, catalog: Catalog }>()
    const [draft, setDraft] = useState(false)
    const snapshot = loaded && loaded.catalog === catalog && loaded.draft === draft ? loaded.snapshot : undefined
    const [manage, setManage] = useState(false)
    const [target, setTarget] = useState(0)
    const [complete, setComplete] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [insecure, setInsecure] = useState(false)

    function selectYear(next: Catalog, value: number, preview = false) {
        const current = reportRoute(plugin)
        const fromUrl = current.server ? 'server' : 'personal'
        const selected = next.admin ? (plugin ? fromUrl : scope) : 'personal'
        const showDraft = plugin
            ? next.admin && new URLSearchParams(location.search).get('draft') === '1'
            : preview || (!next.published.includes(value) && next.drafts.includes(value))
        const path = reportPath(plugin, current.base, value, selected)
        const search = plugin ? (showDraft ? '?draft=1' : '') : location.search
        if (location.pathname !== path || location.search !== search) {
            const method = !plugin && current.year && current.year !== value ? 'pushState' : 'replaceState'
            history[method](null, '', path + search + location.hash)
        }
        setScope(selected)
        setYear(value)
        setTarget(value >= 2000 && value <= next.currentYear ? value : next.currentYear)
        setDraft(showDraft)
        setManage(false)
        setError('')
    }

    async function load(preferred?: number, preview = false) {
        const next = await api<Catalog>('catalog')
        selectYear(next, preferred ?? reportRoute(plugin).year ?? defaultYear(next), preview)
        setCatalog(next)
    }

    function reset() {
        setCatalog(null)
        setError('')
        setManage(false)
        setScope('personal')
        setLoaded(undefined)
    }

    useEffect(() => {
        function signedOut(event: Event) {
            setInsecure((event as CustomEvent).detail === true || (plugin && !window.isSecureContext))
            reset()
        }
        window.addEventListener('signedout', signedOut)
        load().catch(e => {
            if (e.message !== '请检查账号密码或重新登录') setError(e.message)
        })
        return () => window.removeEventListener('signedout', signedOut)
    }, [])

    useEffect(() => {
        if (!catalog) return
        const navigate = () => selectYear(catalog, reportRoute(plugin).year ?? defaultYear(catalog))
        window.addEventListener('popstate', navigate)
        return () => window.removeEventListener('popstate', navigate)
    }, [catalog, scope])

    const available = catalog && (draft ? catalog.drafts : catalog.published).includes(year)
    useEffect(() => {
        let cancelled = false
        setLoaded(undefined)
        if (available && catalog) {
            setError('')
            api<Snapshot>([year, scope, draft ? 'draft' : 'published'].join('/'))
                .then(value => { if (!cancelled) setLoaded({ snapshot: value, draft, catalog }) })
                .catch(async e => {
                    if (cancelled) return
                    if (plugin && (scope === 'server' || draft) && e.status === 403) {
                        const next = await api<Catalog>('catalog').catch(() => null)
                        if (cancelled) return
                        if (next && !next.admin) {
                            selectYear(next, year)
                            setCatalog(next)
                            return
                        }
                    }
                    setError(e.message)
                })
        }
        return () => { cancelled = true }
    }, [year, scope, draft, catalog, available])

    async function action(fn: () => Promise<void>) {
        setBusy(true)
        setError('')
        try {
            await fn()
        } catch (e) {
            setError((e as Error).message)
        } finally {
            setBusy(false)
        }
    }

    if (catalog === undefined) return <main className="empty">{error || '正在连接…'}</main>
    if (!catalog) return <main className="login">
        <form onSubmit={event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            action(async () => {
                await api('login', Object.fromEntries(fields))
                await load()
            })
        }}>
            <Brand/>
            <h1>登录查看年度报告</h1>
            {insecure && <small role="alert">当前应用通过 HTTP 连接 Emby，账号和密码将以明文传输。请在可信网络中使用，建议改用 HTTPS。</small>}
            <label>Emby 账号<input required name="username" autoComplete="username"/></label>
            <label>密码<input type="password" name="password" autoComplete="current-password"/></label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>登录</button>
        </form>
    </main>

    const otherScope = scope === 'personal' ? 'server' : 'personal'
    const otherUrl = plugin && catalog.admin
        ? reportPath(true, reportRoute(true).base, year, otherScope) + (draft ? '?draft=1' : '')
        : undefined
    function switchReport() {
        if (otherUrl) history.pushState(null, '', otherUrl)
        setScope(otherScope)
    }
    const content = <>
        {error && <p role="alert">{error}</p>}
        {draft && available && <p className="notice">草稿预览 · 仅管理员可见</p>}
        {!available ? <div className="empty"><Clapperboard/><h2>{year} 年报告{draft ? '草稿不存在' : '尚未发布'}</h2>
            {!plugin && catalog.admin && <button className="primary" onClick={() => setManage(true)}>管理报告</button>}
        </div> : snapshot && snapshot.year === year && snapshot.report.scope === scope ?
            <Report key={year + scope + snapshot.created + draft} snapshot={snapshot} draft={draft}
                serverReportUrl={otherScope === 'server' ? otherUrl : undefined}
                switchReport={catalog.admin ? switchReport : undefined}/> :
            !error && <div className="empty">正在加载报告…</div>}
    </>
    if (plugin) return <main className="plugin">{content}</main>

    const years = [...new Set([...catalog.published, ...catalog.drafts, year])].sort((a,b) => b-a)
    const run = (command: 'generate' | 'publish') => action(async () => {
        await api(target + '/' + command, { complete })
        await load(target, command === 'generate')
    })
    return <>
        <header><nav>
            <Brand/>
            {catalog.admin && <div className="switch">
                <button aria-pressed={scope === 'personal'} onClick={() => setScope('personal')}><UserRound/>我的年度</button>
                <button aria-pressed={scope === 'server'} onClick={() => setScope('server')}><Server/>服务器年度</button>
            </div>}
            <div className="tools">
                {catalog.demo && <small>演示数据</small>}
                <label className="picker">
                    <select aria-label="报告年份" value={year} onChange={e => selectYear(catalog, Number(e.target.value))}>
                        {years.map(y => <option key={y} value={y}>{y} 年</option>)}
                    </select><ChevronDown/>
                </label>
                {catalog.admin && <button title="管理报告" aria-label="管理报告" onClick={() => {
                    setTarget(year >= 2000 && year <= catalog.currentYear ? year : catalog.currentYear)
                    setComplete(false)
                    setManage(!manage)
                    setError('')
                }}>{manage ? <X/> : <Settings2/>}</button>}
                {!catalog.demo && <button title={catalog.name + ' · 退出登录'} aria-label="退出登录" onClick={() => action(async () => {
                    await api('logout', {})
                    reset()
                })}><LogOut/></button>}
            </div>
        </nav></header>
        <main>
            {manage && catalog.admin && <section className="manage">
                <h2>报告管理</h2>
                <label>统计年份 <select value={target} disabled={busy} onChange={e => {
                    setTarget(+e.target.value)
                    setComplete(false)
                }}>
                    {Array.from({ length: catalog.currentYear - 1999 }, (_, i) => catalog.currentYear - i)
                        .map(y => <option key={y}>{y}</option>)}
                </select></label>
                {target < catalog.currentYear && <label className="confirm">
                    <input type="checkbox" checked={complete} disabled={busy} onChange={e => setComplete(e.target.checked)}/>
                    已核实全年数据完整
                </label>}
                <button disabled={busy} onClick={() => run('generate')}>{busy ? '处理中…' : '生成草稿'}</button>
                {catalog.drafts.includes(target) && <>
                    <button disabled={busy} onClick={() => selectYear(catalog, target, true)}>预览草稿</button>
                    <button disabled={busy} className="primary" onClick={() => {
                        if (confirm('发布 ' + target + ' 年报告？这会替换该年已发布版本，用户将能看到自己的报告。')) run('publish')
                    }}>发布草稿</button>
                </>}
                {catalog.published.includes(target) && <button onClick={() => selectYear(catalog, target)}>查看已发布</button>}
                <small>重新生成将覆盖本年度的草稿。个人和服务器报告一起发布。</small>
            </section>}
            {content}
        </main>
    </>
}
