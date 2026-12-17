import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Snapshot } from '../../packages/report-sdk/index.ts'
import { App } from '../portal/app.tsx'
import { apiBase, reportRoute } from '../portal/routes.ts'
import '../portal/styles.css'
import './plugin.css'

const base = location.origin + apiBase(reportRoute(true).base)

function webSession(): string {
    const id = document.querySelector<HTMLMetaElement>('meta[name="emby-server-id"]')?.content
    if (!id) return ''
    try {
        // Emby Web 4.10 keeps multiple users per server. Only use its active account.
        const current = JSON.parse(localStorage.getItem('servercredentials3') || '{}')
        const server = current.Servers?.find((entry: { Id: string }) => entry.Id === id)
        if (server) {
            if (!server.UserId) return ''
            const active = server.Users?.find((user: { UserId: string }) => user.UserId === server.UserId)
            return typeof active?.AccessToken === 'string' ? active.AccessToken : ''
        }
        const credentials = JSON.parse(localStorage.getItem('emby_credentials') || '{}')
        const servers = credentials.Servers as { Id: string, AccessToken?: string }[]
        const session = servers?.find(server => server.Id === id)
        return typeof session?.AccessToken === 'string' ? session.AccessToken : ''
    } catch {
        return ''
    }
}

let token = webSession()
let shared = !!token
const device = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')

function signOut() {
    shared = false
    token = ''
    window.dispatchEvent(new Event('signedout'))
}

window.addEventListener('storage', event => {
    if (shared && (!event.key || event.key === 'servercredentials3' || event.key === 'emby_credentials') &&
        token !== webSession()) signOut()
})

async function api<T>(route: string, body?: object): Promise<T> {
    const login = route === 'login'
    if (!login && !token) {
        window.dispatchEvent(new Event('signedout'))
        throw new Error('请检查账号密码或重新登录')
    }
    const path = login ? 'Users/AuthenticateByName' : 'Wrapped/' + route
    const fields = body as { username: string, password: string }
    const session = token
    const response = await fetch(base + path, {
        method: login ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        headers: {
            ...(!shared && { 'X-Emby-Authorization': 'Emby Client="Emby Wrapped", Device="Browser", DeviceId="' + device + '", Version="1.0"' }),
            ...(session && { 'X-Emby-Token': session }),
            ...(login && { 'Content-Type': 'application/json' })
        },
        body: login ? JSON.stringify({ Username: fields.username, Pw: fields.password }) : undefined
    })
    const data = await response.json().catch(() => null)
    if (session !== token) throw new Error('登录已更改')
    if (response.status === 401 || (shared && route === 'catalog' && response.status === 403) || (login && !data?.AccessToken)) {
        signOut()
        throw new Error('请检查账号密码或重新登录')
    }
    if (!response.ok || data?.error || !data) {
        const message = data?.error || (response.status === 403 ? '无权访问，请重新登录' : '请求失败，请检查 Emby 和插件日志')
        throw Object.assign(new Error(message), { status: response.status })
    }
    if (login) {
        token = data.AccessToken
        return undefined as T
    }
    return data
}

function AnnualReport({ snapshot, draft }: { snapshot: Snapshot, draft: boolean }) {
    const [source, setSource] = useState('')
    const sent = useRef(false)
    const [error, setError] = useState('')
    useEffect(() => {
        let cancelled = false
        api<{ html: string }>(snapshot.year + '/pack').then(({ html }) => {
            if (cancelled) return
            const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
            setSource('<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
                html.replace(/^<!doctype html>/i, ''))
        }).catch(e => { if (!cancelled) setError(e.message) })
        return () => { cancelled = true }
    }, [snapshot])
    if (!source) return <div className="empty">{error || '正在加载年度资源…'}</div>
    return <iframe title={snapshot.year + ' 年报告'} sandbox="allow-scripts allow-downloads"
        referrerPolicy="no-referrer" srcDoc={source} onLoad={event => {
            // Opaque sandbox origins require "*". Never resend after a frame navigation.
            if (sent.current) return
            sent.current = true
            event.currentTarget.contentWindow?.postMessage({ snapshot, draft }, '*')
        }}/>
}

createRoot(document.getElementById('root')!).render(<App api={api} Report={AnnualReport}/>)
