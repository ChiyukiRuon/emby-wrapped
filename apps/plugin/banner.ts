// Emby Web keeps inactive views in the DOM and replaces the home sections on refresh.
(() => {
    const web = window as Window & {
        wrappedBannerLoaded?: boolean
        ApiClient?: { getUrl(path: string): string, accessToken(): string }
    }
    if (web.wrappedBannerLoaded) return
    web.wrappedBannerLoaded = true

    const banner = document.createElement('aside')
    banner.className = 'padded-left padded-left-page padded-right'
    banner.setAttribute('aria-label', '年度观影报告')
    banner.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.85em;
            margin:.5em 0 1.25em;padding:1em 1.25em;border-radius:.8em;color:white;
            background:radial-gradient(ellipse at 80% 140%,#247866,transparent 65%),linear-gradient(115deg,#20263c,#103b40)">
            <strong style="font-size:1.1em;line-height:1.5"></strong>
            <a class="button-submit" target="_blank" rel="noopener noreferrer" style="color:white;font-weight:600;
                border-radius:2em;padding:.6em 1.1em;text-decoration:none;white-space:nowrap">查看我的报告 ↗</a>
        </div>`
    const title = banner.querySelector('strong')!
    const link = banner.querySelector('a')!
    let container: HTMLElement | null = null
    let expiresAt = 0
    let token = ''
    let timer: number | undefined
    let pending: AbortController | undefined

    function onHomePage() {
        return !document.hidden && /^#!?\/home(?:[/?]|$)/i.test(location.hash)
    }

    function home() {
        return onHomePage() ? document.querySelector<HTMLElement>('.homeSectionsContainer.is-active > .sections') : null
    }

    async function sync(refresh = false) {
        const target = home()
        const client = web.ApiClient
        const session = target && client?.accessToken() || ''
        const changed = target !== container || session !== token
        if (changed || performance.now() >= expiresAt) {
            expiresAt = 0
            banner.remove()
        } else if (target && target.firstElementChild !== banner) {
            target.prepend(banner)
        }
        if (!refresh && !changed) return
        clearTimeout(timer)
        pending?.abort()
        container = target
        token = session
        if (!target || !client || !session) return

        const controller = new AbortController()
        pending = controller
        let delay = 60000
        try {
            const response = await fetch(client.getUrl('Wrapped/banner'), {
                cache: 'no-store', redirect: 'error', mode: 'same-origin', signal: controller.signal,
                headers: { 'X-Emby-Token': session }
            })
            const data = response.ok ? await response.json() : {}
            if (controller.signal.aborted || home() !== target || session !== client.accessToken()) return
            if (!Number.isInteger(data.year) || !(data.remainingMs > 0)) {
                expiresAt = 0
                banner.remove()
                return
            }
            title.textContent = data.year + ' 年度观影报告已发布'
            link.href = client.getUrl('wrapper/' + data.year)
            expiresAt = performance.now() + data.remainingMs
            if (target.firstElementChild !== banner) target.prepend(banner)
            delay = Math.min(delay, data.remainingMs)
        } catch {
            if (!controller.signal.aborted) {
                expiresAt = 0
                banner.remove()
            }
        } finally {
            if (!controller.signal.aborted) timer = window.setTimeout(() => sync(true), Math.ceil(delay))
        }
    }

    let scheduled = false
    function schedule() {
        if (scheduled) return
        scheduled = true
        window.setTimeout(() => {
            scheduled = false
            sync()
        }, 100)
    }
    const observer = new MutationObserver(schedule)
    function onNavigation() {
        observer.disconnect()
        if (onHomePage()) {
            observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
        }
        sync(true)
    }
    // Emby also navigates with history.replaceState, which doesn't dispatch hashchange.
    document.addEventListener('viewshow', onNavigation, true)
    window.addEventListener('hashchange', onNavigation)
    document.addEventListener('visibilitychange', onNavigation)
    window.addEventListener('pageshow', onNavigation)
    onNavigation()
})()
