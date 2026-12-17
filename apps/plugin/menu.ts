import type { Catalog } from '../../packages/report-sdk/index.ts'

declare function define(dependencies: string[], factory: () => (view: HTMLElement) => void): void
declare const ApiClient: {
    getUrl: (path: string) => string
    accessToken: () => string
}

type Settings = {
    year: number
    ready: boolean
    pending?: { year: number, publishAt: string }
}

type AdminCatalog = Catalog & { banner: { enabled: boolean, days: number } }

define([], () => function (view) {
    function localInput(date: Date) {
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    }

    const root = view.querySelector<HTMLElement>('.wrappedSettings')
    if (!root) {
        // The 1.0 settings view may still be in the dashboard's page cache.
        view.addEventListener('viewshow', () => location.replace('#!/configurationpage?name=EmbyWrappedAdmin'))
        return
    }
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
    const controls = root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')
    const year = find<HTMLSelectElement>('[data-year]')
    const installed = find<HTMLSelectElement>('[data-installed]')
    const activate = find<HTMLButtonElement>('[data-activate]')
    const generate = find<HTMLButtonElement>('[data-generate]')
    const publish = find<HTMLButtonElement>('[data-publish]')
    const complete = find<HTMLInputElement>('[data-complete]')
    const file = find<HTMLInputElement>('[type=file]')
    const time = find<HTMLInputElement>('[type=datetime-local]')
    const save = find<HTMLButtonElement>('[data-schedule] [type=submit]')
    const cancel = find<HTMLButtonElement>('[data-cancel]')
    const refresh = find<HTMLButtonElement>('[data-refresh]')
    const bannerEnabled = find<HTMLInputElement>('[data-banner-enabled]')
    const bannerDays = find<HTMLInputElement>('[data-banner-days]')
    const status = find('[role=status]')
    const error = find('[role=alert]')
    find('[data-zone]').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone
    let catalog: AdminCatalog | undefined
    let settings: Settings | undefined
    let busy = false

    async function request<T>(route: string, body?: object): Promise<T> {
        const response = await fetch(ApiClient.getUrl('Wrapped/' + route), {
            method: body ? 'POST' : 'GET',
            cache: 'no-store',
            redirect: 'error',
            headers: {
                'X-Emby-Token': ApiClient.accessToken(),
                ...(body && { 'Content-Type': 'application/json' })
            },
            body: JSON.stringify(body)
        })
        const data = await response.json().catch(() => null)
        if (!response.ok || !data || data.error) {
            const message = response.status === 403 ? '仅管理员可以管理报告' : '操作失败，请检查 Emby 登录状态和插件日志'
            throw new Error(data?.error || message)
        }
        return data
    }

    function links(selector: string, visible: boolean, draft: boolean) {
        const group = find(selector)
        group.hidden = !visible
        const path = 'wrapper/' + year.value
        const query = draft ? '?draft=1' : ''
        group.querySelector<HTMLAnchorElement>('[data-personal]')!.href = ApiClient.getUrl(path) + query
        group.querySelector<HTMLAnchorElement>('[data-server]')!.href = ApiClient.getUrl(path + '/server') + query
    }

    function renderYear() {
        if (!catalog) return
        const target = Number(year.value)
        const packs = catalog.packages?.filter(pack => pack.year === target) ?? []
        const active = packs.find(pack => pack.active)
        const draft = catalog.drafts.includes(target)
        const published = catalog.published.includes(target)
        find('[data-summary]').textContent = [
            active ? '已启用 v' + active.version : '未安装资源包',
            published ? '已发布' : '尚未发布',
            ...(draft ? ['有草稿'] : [])
        ].join(' · ')
        installed.replaceChildren(...packs.map(pack => new Option('v' + pack.version, pack.version, false, pack.active)))
        find('[data-versions]').hidden = packs.length < 2
        activate.disabled = !installed.value || installed.value === active?.version
        complete.checked = false
        complete.closest('label')!.hidden = target >= catalog.currentYear
        generate.disabled = publish.disabled = !active
        publish.hidden = !draft
        find('[data-draft-status]').textContent = !active ? '请先安装 ' + target + ' 年资源包。' :
            draft ? '重新生成将覆盖现有草稿。发布后，个人与服务器报告会一起更新。' :
                '生成 ' + target + ' 年草稿后，可分别预览个人和服务器报告。'
        links('[data-published]', published && !!active, false)
        links('[data-draft]', draft && !!active, true)
    }

    function renderSchedule(plan: Settings) {
        const { year, ready, pending } = plan
        const at = pending && new Date(pending.publishAt)
        find('[data-status]').textContent = pending && at
            ? pending.year + ' 年报告计划于 ' + at.toLocaleString() + ' 发布。'
            : '尚未设置定时发布。'
        find('[data-hint]').textContent = ready
            ? '定时发布适用于最新的 ' + year + ' 年报告。到时将发布该年的最新草稿。'
            : '请先生成最新年度的草稿，再设置发布时间。'
        time.setCustomValidity('')
        time.value = at && pending.year === year ? localInput(at) : ''
        time.disabled = save.disabled = !ready
        cancel.hidden = !pending
    }

    async function update(message = '', operation?: () => Promise<unknown>, feedback = status) {
        if (busy) return
        busy = true
        error.textContent = ''
        if (bannerEnabled) find('[data-banner-status]').textContent = ''
        status.textContent = operation ? '正在处理，请稍候…' : '正在读取设置…'
        const disabled = Array.from(controls, control => control.disabled)
        controls.forEach(control => { control.disabled = true })
        try {
            await operation?.()
            const next = await request<AdminCatalog>('catalog')
            if (!next.admin) throw new Error('仅管理员可以管理报告')
            const plan = await request<Settings>('schedule')
            const selected = Number(year.value) || next.currentYear
            catalog = next
            settings = plan
            year.replaceChildren(...Array.from({ length: next.currentYear - 1999 }, (_, i) => {
                const value = next.currentYear - i
                return new Option(value + ' 年', String(value), false, value === selected)
            }))
            controls.forEach(control => { control.disabled = false })
            renderYear()
            renderSchedule(plan)
            if (bannerEnabled && next.banner) {
                bannerEnabled.checked = next.banner.enabled
                bannerDays.value = String(next.banner.days)
                bannerDays.disabled = !bannerEnabled.checked
                find('[data-banner-hint]').hidden = !bannerEnabled.checked || 'wrappedBannerLoaded' in window
            }
            status.textContent = ''
            feedback.textContent = message
        } catch (e) {
            if (catalog) controls.forEach((control, i) => { control.disabled = disabled[i] })
            refresh.disabled = false
            status.textContent = ''
            error.textContent = (e as Error).message
            error.scrollIntoView({ block: 'nearest' })
        } finally {
            busy = false
        }
    }

    function install(body: object) {
        return update('已启用 ' + year.value + ' 年资源包', () => request(year.value + '/install', body))
    }

    view.addEventListener('viewshow', () => update())
    year.addEventListener('change', () => {
        status.textContent = error.textContent = ''
        renderYear()
    })
    find('[data-install]').addEventListener('submit', event => {
        event.preventDefault()
        install({
            repository: find<HTMLInputElement>('[data-repo]').value.trim(),
            version: find<HTMLInputElement>('[data-version]').value.trim()
        })
    })
    file.addEventListener('change', () => {
        const zip = file.files?.[0]
        file.value = ''
        if (!zip) return
        update('已导入并启用 ' + year.value + ' 年资源包', async () => {
            if (zip.size > 8 * 1024 * 1024) throw new Error('ZIP 不能超过 8 MiB')
            const content = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader()
                reader.onload = () => resolve(String(reader.result).split(',')[1])
                reader.onerror = () => reject(new Error('文件读取失败'))
                reader.readAsDataURL(zip)
            })
            return request(year.value + '/install', { zip: content })
        })
    })
    installed.addEventListener('change', () => {
        activate.disabled = !!catalog?.packages?.some(pack =>
            pack.year === Number(year.value) && pack.active && pack.version === installed.value)
    })
    activate.addEventListener('click', () => install({ activate: installed.value }))
    generate.addEventListener('click', () => {
        if (catalog?.drafts.includes(Number(year.value)) && !confirm('重新生成将覆盖 ' + year.value + ' 年草稿，是否继续？')) return
        update('已生成 ' + year.value + ' 年草稿', () => request(year.value + '/generate', { complete: complete.checked }))
    })
    publish.addEventListener('click', () => {
        if (!confirm('发布 ' + year.value + ' 年报告？这会替换该年已发布版本，用户将能看到自己的报告。')) return
        update('已发布 ' + year.value + ' 年报告', () => request(year.value + '/publish', {}))
    })
    find('[data-banner]')?.addEventListener('input', () => {
        if (!bannerEnabled.checked && !bannerDays.validity.valid && catalog) {
            bannerDays.value = String(catalog.banner.days)
        }
        bannerDays.disabled = !bannerEnabled.checked
        find('[data-banner-hint]').hidden = !bannerEnabled.checked || 'wrappedBannerLoaded' in window
        find('[data-banner-status]').textContent = ''
    })
    find('[data-banner]')?.addEventListener('submit', event => {
        event.preventDefault()
        const body = { enabled: bannerEnabled.checked, days: Number(bannerDays.value) }
        update('已保存横幅设置', () => request('banner', body), find('[data-banner-status]'))
    })
    find('[data-schedule]').addEventListener('submit', event => {
        event.preventDefault()
        if (!settings?.ready || save.disabled) return
        const at = new Date(time.value)
        if (!(at.getTime() > Date.now()) || localInput(at) !== time.value) {
            time.setCustomValidity('请选择有效的将来时间')
            time.reportValidity()
            return
        }
        if (settings.pending && !confirm('是否替换原有的定时发布计划？')) return
        const body = { year: settings.year, publishAt: at.toISOString() }
        update('已保存定时发布', () => request('schedule', body))
    })
    time.addEventListener('input', () => time.setCustomValidity(''))
    cancel.addEventListener('click', () => update('已取消定时发布', () => request('schedule', { cancel: true })))
    refresh.addEventListener('click', () => update())
})
