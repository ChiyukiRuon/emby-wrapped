import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Pause, Play, X } from 'lucide-react'
import type { Rank } from '../../packages/statistics/index.ts'
import './artwork.css'

export type Artwork = {
    src: (item?: Rank) => string | undefined
    open: (item: Rank, period?: string) => void
}

export function Backdrop({ src }: { src?: string }) {
    if (!src) return null
    return <div className="backdrop" aria-hidden="true"><img key={src} alt="" src={src}/></div>
}

export function Surround({ current, images, paused }: { current: string, images: string[], paused: boolean }) {
    // Interleave the two sides so the most visible columns show different works.
    const columns = [0, 2, 4, 6, 1, 3, 5, 7]
    const stride = columns.length % images.length === 0 ? 3 : columns.length
    return createPortal(<div aria-hidden="true" className="surround" data-paused={paused}>
        <Backdrop src={current}/>
        {images.length >= 4 && <div className="wall">
            {columns.map(column => {
                const strip = Array.from({ length: 6 }, (_, row) => images[(row * stride + column) % images.length])
                // The second copy meets the first at exactly half the track height.
                return <div key={column}>
                    {[...strip, ...strip].map((src, i) =>
                        <img key={i} src={src} alt="" className={src === current ? 'lit' : ''}/>)}
                </div>
            })}
        </div>}
    </div>, document.body)
}

type ReelProps = {
    items: Rank[]
    art: Artwork
    index: number
    select: (i: number) => void
    paused: boolean
    pause: (paused: boolean) => void
}

export function Reel({ items, art, index, select, paused, pause }: ReelProps) {
    const current = items[index]
    const count = items.length
    return <div className="reel">
        <div className="covers">
            {items.map((item, i) => {
                const offset = (i - index + count) % count
                const position = !offset ? 'front' : offset === 1 ? 'right' : offset === count - 1 ? 'left' : 'away'
                return <button key={item.cover} className={position} inert={position === 'away'}
                    aria-label={(offset ? '切换到' : '查看') + item.title}
                    onClick={() => {
                        if (!offset) art.open(item)
                        else {
                            pause(true)
                            select(i)
                        }
                    }}>
                    <img src={art.src(item)} alt="" draggable={false}/>
                </button>
            })}
        </div>
        <div className="caption">
            <button onClick={() => art.open(current)}><span>{current.title}</span><ChevronRight/></button>
            {count > 1 && <button aria-label={paused ? '播放封面' : '暂停封面'} onClick={() => pause(!paused)}>
                {paused ? <Play/> : <Pause/>}
            </button>}
        </div>
    </div>
}

type Details = { item: Rank, period: string }

export function Detail({ selection, src, close, server }: {
    selection: Details, src?: string, close: () => void, server: boolean
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        dialog.current?.showModal()
    }, [])
    const { item, period } = selection
    const minutes = Math.floor(item.seconds / 60)
    return <dialog ref={dialog} className="detail" aria-label="作品详情" onClose={close}
        onClick={event => { if (event.target === dialog.current) dialog.current.close() }}>
        <div className="detailInner">
            {src && <img src={src} alt={item.title + '封面'}/>}
            <button className="dismiss" aria-label="关闭详情" onClick={() => dialog.current?.close()}><X/></button>
            <small>{period} · {item.movie ? '电影' : '剧集'}</small>
            <h2>{item.title}</h2>
            <p>{minutes >= 60 && Math.floor(minutes / 60) + ' 小时 '}
                {minutes ? minutes % 60 + ' 分钟' : item.seconds + ' 秒'} · 播放 {item.plays} 次
                {server && ' · ' + item.audience + ' 个账号'}</p>
        </div>
    </dialog>
}
