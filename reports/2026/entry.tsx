import { createRoot } from 'react-dom/client'
import type { Snapshot } from '../../packages/report-sdk/index.ts'
import { Report } from './report.tsx'
import '../../apps/portal/styles.css'
import './theme.css'
import './frame.css'

window.addEventListener('message', function receive(event: MessageEvent<{ snapshot: Snapshot, draft: boolean }>) {
    if (event.source !== parent || event.data?.snapshot?.version !== 1) return
    window.removeEventListener('message', receive)
    createRoot(document.getElementById('root')!).render(<main><Report {...event.data}/></main>)
})
