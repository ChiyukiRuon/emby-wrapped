import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'

type Chapter = { title: string, content: ReactNode }

function canScroll(page: HTMLElement, direction: number) {
    return direction < 0 ? page.scrollTop > 1 : page.scrollTop + page.clientHeight < page.scrollHeight - 1
}

export function Pages({ chapters, onPage }: { chapters: Chapter[], onPage: (page: number) => void }) {
    const [current, setCurrent] = useState(0)
    const stage = useRef<HTMLDivElement>(null)
    const last = chapters.length - 1

    useEffect(() => onPage(current), [current, onPage])

    useEffect(() => {
        const viewport = stage.current!
        let lastWheel = -Infinity
        let distance = 0
        let turned = false
        let swipe: { x: number, y: number, up: boolean, down: boolean } | undefined

        function active() {
            return viewport.querySelector<HTMLElement>('.chapter:not([inert])')!
        }

        function ignore(event: Event) {
            return document.querySelector('dialog[open]') ||
                (event.target instanceof Element && event.target.closest('input,select,textarea,.manage,[contenteditable]'))
        }

        function move(direction: number) {
            setCurrent(index => Math.max(0, Math.min(last, index + direction)))
        }

        // A trackpad sends a stream of diminishing deltas after the fingers lift.
        function wheel(event: WheelEvent) {
            if (ignore(event) || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
            const delta = event.deltaY * (event.deltaMode === 0 ? 1 : event.deltaMode === 1 ? 16 : viewport.clientHeight)
            if (event.timeStamp - lastWheel > 160 || delta * distance < 0) {
                distance = 0
                turned = false
            }
            lastWheel = event.timeStamp
            const page = active()
            if (!turned && canScroll(page, delta)) {
                if (!page.contains(event.target as Node)) {
                    event.preventDefault()
                    page.scrollBy(0, delta)
                }
                return
            }
            event.preventDefault()
            distance += delta
            if (!turned && Math.abs(distance) >= 24) {
                turned = true
                move(Math.sign(distance))
            }
        }

        function start(event: TouchEvent) {
            swipe = undefined
            if (ignore(event) || event.touches.length !== 1) return
            const page = active()
            const { clientX: x, clientY: y } = event.touches[0]
            swipe = { x, y, up: !canScroll(page, -1), down: !canScroll(page, 1) }
        }

        function end(event: TouchEvent) {
            if (!swipe || ignore(event)) return
            const { clientX, clientY } = event.changedTouches[0]
            const dy = swipe.y - clientY
            if (Math.abs(dy) >= 40 && Math.abs(dy) > Math.abs(swipe.x - clientX) && (dy > 0 ? swipe.down : swipe.up)) {
                move(Math.sign(dy))
            }
            swipe = undefined
        }

        function key(event: KeyboardEvent) {
            if (ignore(event) || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
            if (event.key === ' ' && event.target instanceof Element && event.target.closest('button')) return
            const forward = ['ArrowDown', 'PageDown'].includes(event.key) || (event.key === ' ' && !event.shiftKey)
            const backward = ['ArrowUp', 'PageUp'].includes(event.key) || (event.key === ' ' && event.shiftKey)
            if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return
            const direction = forward ? 1 : -1
            const page = active()
            if ((forward || backward) && canScroll(page, direction)) {
                event.preventDefault()
                page.scrollBy(0, direction * page.clientHeight * 0.8)
                return
            }
            event.preventDefault()
            if (event.repeat) return
            viewport.dataset.instant = 'true'
            if (event.key === 'Home') setCurrent(0)
            else if (event.key === 'End') setCurrent(last)
            else move(direction)
        }

        function enableMotion() {
            delete viewport.dataset.instant
        }

        window.addEventListener('wheel', enableMotion, { passive: true })
        window.addEventListener('wheel', wheel, { passive: false })
        window.addEventListener('pointerdown', enableMotion)
        window.addEventListener('keydown', key)
        viewport.addEventListener('touchstart', start, { passive: true })
        viewport.addEventListener('touchend', end)
        return () => {
            window.removeEventListener('wheel', enableMotion)
            window.removeEventListener('wheel', wheel)
            window.removeEventListener('pointerdown', enableMotion)
            window.removeEventListener('keydown', key)
            viewport.removeEventListener('touchstart', start)
            viewport.removeEventListener('touchend', end)
        }
    }, [last])

    return <article className="story" aria-label="年度观影报告">
        <div className="stage" ref={stage}>
            {chapters.map(({ title, content }, i) => <div key={title}
                className="chapter" role="group" aria-label={title} inert={i !== current}
                style={{ transform: 'translateY(' + Math.sign(i - current) * 100 + '%)' }}>
                {content}
            </div>)}
        </div>
        <div className="pager" role="navigation" aria-label="报告翻页">
            <div className="position" aria-live="polite" aria-atomic="true">
                <b>0{current + 1}</b> / 0{chapters.length} <span>{chapters[current].title}</span>
            </div>
            <div className="steps">
                {chapters.map(({ title }, i) => <button key={title} title={title} aria-label={'跳到' + title}
                    aria-current={i === current ? 'step' : undefined} onClick={() => setCurrent(i)}/>)}
            </div>
            <div className="turn">
                <button aria-label="上一页" disabled={!current} onClick={() => setCurrent(current - 1)}><ArrowUp/></button>
                {current === last
                    ? <button aria-label="回到首页" onClick={() => setCurrent(0)}>回到首页<RotateCcw/></button>
                    : <button aria-label="下一页" onClick={() => setCurrent(current + 1)}>
                        {current ? '下一页' : <><span className="wheelHint">向下滚动</span><span className="touchHint">上滑翻页</span></>}<ArrowDown/>
                    </button>}
            </div>
        </div>
    </article>
}
