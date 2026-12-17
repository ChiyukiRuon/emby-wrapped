import { useEffect, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import type { Snapshot } from '../../packages/report-sdk/index.ts'

export function Poster({ snapshot, mood, close }: { snapshot: Snapshot, mood: string, close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const [ready, setReady] = useState(false)
    useEffect(() => {
        dialog.current?.showModal()
        const image = new Image()
        const { year, report } = snapshot
        image.onload = () => {
            const ctx = canvas.current?.getContext('2d')
            if (!ctx) return
            const theme = getComputedStyle(document.documentElement)
            ctx.fillStyle = theme.getPropertyValue('--bg')
            ctx.fillRect(0, 0, 900, 1280)
            ctx.fillStyle = '#346630'
            ctx.fillRect(0, 0, 900, 500)
            ctx.globalCompositeOperation = 'luminosity'
            ctx.drawImage(image, 0, 0, 900, 500)
            ctx.globalCompositeOperation = 'source-over'
            ctx.textAlign = 'center'
            ctx.fillStyle = theme.getPropertyValue('--accent')
            ctx.font = 'bold 35px sans-serif'
            ctx.fillText(year + '   /   EMBY WRAPPED', 450, 597)
            ctx.fillStyle = theme.getPropertyValue('--text')
            ctx.font = 'bold 86px sans-serif'
            ctx.fillText(mood, 450, 746)
            ctx.font = 'bold 58px sans-serif'
            ctx.fillText(Math.floor(report.seconds / 3600) + ' 小时 ' + Math.floor(report.seconds / 60) % 60 + ' 分钟', 450, 885)
            ctx.font = '36px sans-serif'
            ctx.fillText('观影 ' + report.activeDays + ' 天   ·   ' + report.works + ' 部电影与剧集', 450, 993)
            ctx.fillStyle = theme.getPropertyValue('--muted')
            ctx.font = '30px sans-serif'
            ctx.fillText(snapshot.source === 'demo' ? '演示数据' : '我的年度观影报告', 450, 1170)
            setReady(true)
        }
        image.src = new URL('../../apps/portal/dusk.svg', import.meta.url).href
    }, [snapshot, mood])
    return <dialog aria-label="年度海报预览" ref={dialog} onClose={close}>
        <canvas width="900" height="1280" ref={canvas}/>
        <div className="row">
            <button onClick={close}><X/>关闭</button>
            <button className="primary" disabled={!ready} onClick={() => {
                const link = document.createElement('a')
                link.download = 'wrapped-' + snapshot.year + '.png'
                link.href = canvas.current!.toDataURL()
                link.click()
            }}><Download/>保存图片</button>
        </div>
    </dialog>
}
