import { createRoot } from 'react-dom/client'
import type { ReportMessage } from '../../packages/report-sdk/index.ts'
import { Report } from './report.tsx'
import '../../apps/portal/styles.css'
import './theme.css'
import './frame.css'

window.addEventListener('message', function receive(event: MessageEvent<ReportMessage>) {
    if (event.source !== parent || event.data?.snapshot?.version !== 1) return
    window.removeEventListener('message', receive)
    const [navigation] = event.ports
    const switchReport = navigation ? () => navigation.postMessage('switch') : undefined
    createRoot(document.getElementById('root')!).render(<main>
        <Report {...event.data} switchReport={switchReport}/>
    </main>)
})
