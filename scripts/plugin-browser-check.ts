import { strict as assert } from 'node:assert'
import { mkdirSync, readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright-core'
import { openArchive } from '../apps/server/archive.ts'
import { generateDemo } from '../apps/server/demo.ts'

const portal = readFileSync('plugins/emby/obj/portal/index.html', 'utf8').replace('__EMBY_SERVER_ID__', 'local')
const menu = readFileSync('plugins/emby/menu.html', 'utf8')
const controller = readFileSync('plugins/emby/obj/portal/menu.js', 'utf8')
const homeScript = readFileSync('plugins/emby/obj/portal/banner.js', 'utf8')
const path = process.argv[2] ?? 'artifacts/emby-wrapped-2026-1.0.0.zip'
const html = Buffer.from(unzipSync(readFileSync(path))['index.html']).toString()
const archive = openArchive(':memory:', 'demo')
await generateDemo(archive, 2025, 'UTC')
await generateDemo(archive, 2026, 'UTC')
mkdirSync('run', { recursive: true })
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome' })
try {
    for (const width of [390, 1366]) {
        const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 800 }, hasTouch: width === 390 })
        page.setDefaultTimeout(6000)
        const errors: string[] = []
        page.on('pageerror', e => { console.error(e.message); errors.push(e.message) })
        page.on('dialog', d => d.accept())
        let installed = false
        let version = '1.0.0'
        const reads: string[] = []
        let published = false
        let draft = false
        let admin = true
        let revoke = false
        let emptyPersonal = false
        let banner = { enabled: true, days: 7 }
        let remainingMs = 60000
        const root = 'https://example.invalid/' + (width === 390 ? '' : 'base/')
        const origin = root + 'emby/'
        const direct = root + 'wrapper/2026'
        let pending: { year: number, publishAt: string } | undefined
        await page.route('**/*', async route => {
            if (route.request().isNavigationRequest() && /\/wrapper\/\d{4}(\/server)?$/.test(new URL(route.request().url()).pathname)) {
                return route.fulfill({ body: portal, contentType: 'text/html' })
            }
            const url = route.request().url().slice(origin.length)
            if (url === 'settings') return route.fulfill({ body: menu, contentType: 'text/html; charset=utf-8' })
            if (url === 'Wrapped/Index') return route.fulfill({ body: portal, contentType: 'text/html' })
            if (url === 'Users/AuthenticateByName') return route.fulfill({ json: { AccessToken: 'test' } })
            if (route.request().headers()['x-emby-token'] === 'expired') return route.fulfill({ status: 401 })
            assert.equal(route.request().headers()['x-emby-token'], 'test')
            if (url === 'Wrapped/banner') {
                if (route.request().method() === 'POST') {
                    banner = route.request().postDataJSON()
                    return route.fulfill({ json: { ok: true } })
                }
                return route.fulfill({ json: published && banner.enabled && remainingMs ? { year: 2026, remainingMs } : {} })
            }
            if (url === 'Wrapped/schedule') {
                if (route.request().method() === 'POST') {
                    const data = route.request().postDataJSON()
                    pending = data.cancel ? undefined : data
                }
                return route.fulfill({ json: { year: 2026, ready: draft, pending } })
            }
            if (url === 'Wrapped/catalog') return route.fulfill({ json: {
                name: 'tester', currentYear: 2026, demo: false, admin, banner, published: published ? [2026, 2025] : [],
                drafts: draft ? [2026] : [], packages: installed ? ['1.0.0', '1.0.1'].map(v => ({ year: 2026, version: v, active: v === version })) : []
            } })
            if (url === 'Wrapped/2026/install') {
                const data = route.request().postDataJSON()
                if (data.activate) version = data.activate
                else if (data.zip) assert.deepEqual(Buffer.from(data.zip, 'base64'), readFileSync(path))
                else assert.deepEqual(data, { repository: 'test/repo', version: '1.0.0' })
                installed = true
            } else if (url === 'Wrapped/2026/generate') draft = true
            else if (url === 'Wrapped/2026/publish') {
                published = true
                draft = false
            } else if (/^Wrapped\/202[56]\/pack$/.test(url)) return route.fulfill({ json: { html } })
            else if (/^Wrapped\/202[56]\/(server|personal)\/(draft|published)$/.test(url)) {
                reads.push(url)
                if (revoke && url.includes('/server/')) {
                    revoke = admin = false
                    return route.fulfill({ status: 403 })
                }
                if (!admin) assert.equal(url, 'Wrapped/2026/personal/published')
                const report = archive.read(Number(url.split('/')[1]), true, url.includes('/server/') ? 'server' : 'personal', '0')!
                if (emptyPersonal && report.report.scope === 'personal') report.report.plays = 0
                return route.fulfill({ json: { ...report, covers: {} } })
            } else throw new Error('意外请求 ' + url)
            return route.fulfill({ json: { ok: true } })
        })
        async function session(token: string) {
            await page.evaluate(({ value, modern }) => {
                const users = [{ UserId: 'other', AccessToken: 'unrelated' }, { UserId: 'active', AccessToken: value }]
                const server = modern ? { Id: 'local', UserId: 'active', Users: users } : { Id: 'local', AccessToken: value }
                localStorage.setItem(modern ? 'servercredentials3' : 'emby_credentials', JSON.stringify({
                    Servers: [{ Id: 'other', AccessToken: 'unrelated' }, server]
                }))
            }, { value: token, modern: width === 1366 })
        }
        await page.goto(origin + 'settings')
        await page.addScriptTag({ content: homeScript })
        await page.addScriptTag({ content: `
            window.ApiClient = { getUrl: path => new URL(path, location.href).href, accessToken: () => 'test' }
            window.define = (_, factory) => {
                const view = document.querySelector('[data-controller="__plugin/EmbyWrappedAdminJs"]')
                factory()(view)
                view.dispatchEvent(new Event('viewshow'))
            }
        ` + controller })
        await page.getByText('尚未设置定时发布。').waitFor()
        const enabled = page.locator('[data-banner-enabled]')
        const days = page.locator('[data-banner-days]')
        const saveBanner = page.getByText('保存横幅设置', { exact: true })
        assert(await enabled.isChecked())
        assert.equal(await days.inputValue(), '7')
        assert(!await page.locator('[data-banner-hint]').isVisible())
        await days.fill('0')
        await saveBanner.click()
        assert.equal(banner.days, 7)
        await days.fill('15')
        await enabled.uncheck()
        assert(await days.isDisabled())
        await saveBanner.click()
        await page.locator('[data-banner-status]').getByText('已保存横幅设置').waitFor()
        assert.deepEqual(banner, { enabled: false, days: 15 })
        await enabled.check()
        await saveBanner.click()
        await page.locator('[data-banner-enabled]:enabled').waitFor()
        assert.deepEqual(banner, { enabled: true, days: 15 })
        await session('test')
        const year = page.locator('[data-year]')
        await year.selectOption('2025')
        assert(await page.locator('[data-complete]').isVisible())
        await year.selectOption('2026')
        assert(!await page.locator('[data-complete]').isVisible())
        const generate = page.getByRole('button', { name: '生成草稿' })
        assert(await generate.isDisabled())
        if (width === 390) await page.locator('input[type=file]').setInputFiles(path)
        else {
            await page.getByPlaceholder('owner/repository').fill('test/repo')
            await page.getByPlaceholder('1.0.0').fill('1.0.0')
            await page.getByText('从 GitHub Releases 下载并启用').click()
        }
        await page.getByText(/已启用 v1/).waitFor()
        await page.screenshot({ path: 'run/plugin-admin-' + width + '.png', fullPage: true })
        await page.locator('[data-installed]').selectOption('1.0.1')
        await page.locator('[data-activate]').click()
        await page.getByText(/已启用 v1\.0\.1/).waitFor()
        await generate.click()
        await page.locator('[data-draft]').waitFor()
        const firstCheck = page.waitForResponse(response => response.url() === origin + 'Wrapped/banner')
        await page.evaluate(() => {
            document.body.insertAdjacentHTML('beforeend', '<div class="homeSectionsContainer is-active"><div class="sections"></div></div>')
            location.hash = '!/home'
        })
        await firstCheck
        const homeLink = page.getByRole('link', { name: /查看我的报告/ })
        assert.equal(await homeLink.count(), 0)
        await page.evaluate(() => { location.hash = '!/configurationpage' })
        await page.locator('[type=datetime-local]').fill('2099-01-01T00:00')
        await page.getByText('保存定时发布').click()
        await page.getByText(/2026 年报告计划于/).waitFor()
        assert.deepEqual(pending, {
            year: 2026, publishAt: await page.evaluate(() => new Date('2099-01-01T00:00').toISOString())
        })
        await page.getByText('取消定时发布').click()
        await page.getByText('尚未设置定时发布。').waitFor()
        assert.equal(pending, undefined)
        const preview = await page.locator('[data-draft] [data-server]').getAttribute('href')
        assert.equal(preview, origin + 'wrapper/2026/server?draft=1')
        await page.locator('[data-publish]').click()
        await page.locator('[data-published]').waitFor()
        assert.equal(await page.locator('[data-published] [data-personal]').getAttribute('href'), origin + 'wrapper/2026')
        assert(!await page.locator('[data-draft]').isVisible())
        remainingMs = 1200
        await page.addScriptTag({ content: homeScript })
        await page.evaluate(() => {
            history.replaceState(null, '', '#!/home')
            document.querySelector('.homeSectionsContainer')!.dispatchEvent(new Event('viewshow'))
        })
        await homeLink.waitFor()
        assert.equal(await homeLink.getAttribute('href'), origin + 'wrapper/2026')
        assert.equal(await homeLink.count(), 1)
        await page.locator('.sections').evaluate(node => node.replaceChildren())
        await homeLink.waitFor()
        remainingMs = 0
        await homeLink.waitFor({ state: 'detached' })
        await generate.click()
        await page.locator('[data-draft]').waitFor()
        const frame = page.frameLocator('iframe')
        const serverLink = frame.locator('a', { hasText: '查看服务器年度报告' })
        const personalButton = frame.getByRole('button', { name: '查看我的个人年度报告', exact: true })
        const reportLinkStyle = () => frame.locator('footer .reportLink').evaluate(link => {
            const { color, backgroundColor, fontSize, fontWeight, minHeight, gap } = getComputedStyle(link)
            return { color, backgroundColor, fontSize, fontWeight, minHeight, gap, icon: link.querySelector('svg')?.innerHTML }
        })
        async function switchToPersonal(url: string, state: 'draft' | 'published') {
            await frame.getByRole('button', { name: '跳到播放设备' }).click()
            await personalButton.click()
            await frame.getByText('这一年，你看了').waitFor()
            assert.equal(page.url(), url)
            assert.equal(reads.at(-1), 'Wrapped/2026/personal/' + state)
            assert.equal(await frame.getByText('查看我的个人年度报告').count(), 0)
        }
        async function switchToServer(url: string, state: 'draft' | 'published') {
            await frame.getByRole('button', { name: '跳到播放设备' }).click()
            assert.equal(await serverLink.getAttribute('href'), new URL(url).pathname + new URL(url).search)
            await serverLink.click()
            await frame.getByText('这一年，全服看了').waitFor()
            assert.equal(page.url(), url)
            assert.equal(reads.at(-1), 'Wrapped/2026/server/' + state)
            assert.equal(await serverLink.count(), 0)
        }
        async function openReport(url: string, scope: 'personal' | 'server', state = 'published') {
            const before = reads.length
            await page.goto(url)
            await frame.getByText(scope === 'personal' ? '这一年，你看了' : '这一年，全服看了').waitFor()
            assert(reads.length > before)
            assert.equal(reads.at(-1), 'Wrapped/2026/' + scope + '/' + state)
            assert.equal(await serverLink.count(), admin && scope === 'personal' ? 1 : 0)
            assert.equal(await frame.getByText('查看我的个人年度报告').count(), scope === 'server' ? 1 : 0)
            assert.equal(await page.locator('header, nav, button, select, .manage').count(), 0)
            assert.equal(await page.locator('.notice').count(), state === 'draft' ? 1 : 0)
            assert(await page.evaluate(() => document.querySelector('iframe')?.contentDocument === null))
            if (state === 'published') {
                const box = await page.locator('iframe').boundingBox()
                assert.equal(box?.y, 0)
                assert.equal(box?.height, page.viewportSize()?.height)
            }
        }
        await openReport(preview, 'server', 'draft')
        const personalStyle = await reportLinkStyle()
        await switchToPersonal(origin + 'wrapper/2026?draft=1', 'draft')
        assert.deepEqual(await reportLinkStyle(), personalStyle)
        await openReport(direct + '?draft=1', 'personal', 'draft')
        await switchToServer(direct + '/server?draft=1', 'draft')
        await page.goBack()
        await frame.getByText('这一年，你看了').waitFor()
        assert.equal(page.url(), direct + '?draft=1')
        await openReport(direct, 'personal')
        const stage = frame.locator('.stage')
        const initial = (await stage.boundingBox())!
        if (width === 390) {
            assert(initial.width > width * 0.9)
            await page.setViewportSize({ width: 844, height: 390 })
        } else {
            assert(Math.abs(initial.width - initial.height * 9 / 16) < 1)
            await page.setViewportSize({ width: 2560, height: 1440 })
        }
        const resized = (await stage.boundingBox())!
        assert(Math.abs(resized.width - resized.height * 9 / 16) < 1)
        if (width === 1366) assert(resized.width > 700)
        await page.setViewportSize({ width, height: width === 390 ? 844 : 800 })
        await switchToServer(direct + '/server', 'published')
        await switchToPersonal(direct, 'published')
        await openReport(direct + '/server', 'server')
        revoke = true
        await openReport(direct + '/server', 'personal')
        assert.equal(page.url(), direct)
        await openReport(preview, 'personal')
        assert.equal(page.url(), origin + 'wrapper/2026')
        await openReport(direct + '/server', 'personal')
        assert.equal(page.url(), direct)
        await page.screenshot({ path: 'run/plugin-' + width + '.png', fullPage: true })
        await frame.getByText('分享年度海报').click()
        const [file] = await Promise.all([page.waitForEvent('download'), frame.getByText('保存图片').click()])
        assert.equal(file.suggestedFilename(), 'wrapped-2026.png')
        await session('expired')
        admin = true
        await page.goto(origin + 'Wrapped/Index')
        await page.locator('[name=username]').fill('tester')
        await page.getByRole('button', { name: '登录', exact: true }).click()
        await frame.getByText('这一年，你看了').waitFor()
        assert.equal(page.url(), origin + 'wrapper/2026')
        await switchToServer(origin + 'wrapper/2026/server', 'published')
        emptyPersonal = true
        await frame.getByRole('button', { name: '跳到播放设备' }).click()
        await personalButton.click()
        await frame.getByText('这一年没有找到有效的观看记录').waitFor()
        await serverLink.click()
        await frame.getByText('这一年，全服看了').waitFor()
        await page.goto(root + 'wrapper/2023')
        await page.locator('[name=username]').fill('tester')
        await page.getByRole('button', { name: '登录', exact: true }).click()
        await page.getByText('2023 年报告尚未发布').waitFor()
        assert.equal(await page.locator('button, select').count(), 0)
        assert.deepEqual(errors, [])
        await page.close()
        console.log('插件浏览器检查通过', width)
    }
} finally {
    archive.close()
    await browser.close()
}
