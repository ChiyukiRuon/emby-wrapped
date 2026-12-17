import { App } from './app.tsx'
import { createRoot } from 'react-dom/client'
import { Report } from '../../reports/2026/report.tsx'
import './styles.css'
import '../../reports/2026/theme.css'

async function api<T>(route: string, body?: object): Promise<T> {
    const response = await fetch('/api/' + route, body ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Wrapped': '1' },
        body: JSON.stringify(body)
    } : {})
    if (!response.ok) {
        const details = await response.json().catch(() => null)
        if (response.status === 401 && route !== 'login') {
            window.dispatchEvent(new CustomEvent('signedout', { detail: details?.insecureUpstream }))
        }
        throw new Error(details?.error || (response.status === 403 ? '无权查看，请刷新页面' : '暂时无法读取报告'))
    }
    return response.json()
}

createRoot(document.getElementById('root')!).render(<App api={api} Report={Report}/>)
