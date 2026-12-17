import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdirSync } from 'node:fs'

mkdirSync('run', { recursive: true })
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome' })
try {
    for (const width of [1366, 390]) {
        const mobile = width === 390
        const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 800 }, hasTouch: mobile })
        page.setDefaultTimeout(6000)
        const errors: string[] = []
        page.on('pageerror', e => errors.push(e.message))
        page.on('dialog', d => d.accept())
        const origin = 'http://127.0.0.1:' + (process.env.PORT || 3000)
        await page.goto(origin)
        await page.getByText('演示数据', { exact: true }).waitFor()
        await page.locator('.time').waitFor()
        const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
        async function chapter(title: string) {
            const current = page.locator('.chapter:not([inert])')
            await page.getByRole('group', { name: title }).waitFor()
            assert.equal(await current.count(), 1)
            await page.evaluate(async () => {
                await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
                    .map(animation => animation.finished.catch(() => {})))
            })
            assert(await current.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1))
            assert(await page.evaluate(() => document.body.scrollHeight <= innerHeight))
        }
        await chapter('年度总览')
        assert.equal(page.url(), origin + '/2026')
        async function checkLayout() {
            const viewport = page.viewportSize()!
            const stage = (await page.locator('.stage').boundingBox())!
            const content = (await page.locator('.chapter:not([inert])').boundingBox())!
            const story = (await page.locator('.story').boundingBox())!
            const pager = (await page.locator('.pager').boundingBox())!
            const steps = (await page.locator('.steps').boundingBox())!
            const turn = (await page.locator('.turn').boundingBox())!
            assert(Math.abs(stage.x * 2 + stage.width - viewport.width) < 1)
            assert(Math.abs(content.width - stage.width) < 1 && Math.abs(content.height - stage.height) < 1)
            assert(Math.abs(pager.y + pager.height - stage.y - stage.height) < 1)
            assert(turn.y + turn.height <= steps.y)
            for (const control of [steps, turn]) {
                assert(Math.abs(control.x + control.width / 2 - stage.x - stage.width / 2) < 1)
            }
            assert.equal(await page.locator('.pager').innerText(), '')
            if (mobile && viewport.width < viewport.height) {
                assert(Math.abs(stage.width - story.width) < 1 && Math.abs(stage.height - story.height) < 1)
            } else {
                assert(Math.abs(stage.width - stage.height * 9 / 16) < 1)
                assert(Math.abs(stage.width - Math.min(story.width, story.height * 9 / 16)) < 1)
            }
            return stage
        }
        const initial = await checkLayout()
        if (!mobile) {
            const step = page.locator('.steps button').nth(1)
            const box = (await step.boundingBox())!
            await step.hover()
            assert(await step.evaluate(el => el.matches(':hover')))
            await page.mouse.move(box.x + box.width / 2, box.y - 2)
            assert(!await step.evaluate(el => el.matches(':hover')))
            const title = page.locator('.hero h1')
            const originalHeight = (await title.boundingBox())!.height
            await page.setViewportSize({ width: 2560, height: 1440 })
            const large = await checkLayout()
            assert(large.width > initial.width)
            assert(Math.abs((await title.boundingBox())!.height / originalHeight - large.width / initial.width) < 0.01)
            await page.setViewportSize({ width: 500, height: 1200 })
            await checkLayout()
            await page.setViewportSize({ width, height: 800 })
        }
        assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth))
        await page.screenshot({ path: 'run/view-' + width + '.png', fullPage: true })
        const hasCovers = await page.locator('.covers').count() > 0
        if (hasCovers) {
            const wall = page.locator('.wall')
            if (!mobile && await wall.count()) {
                assert(await wall.evaluate(el => {
                    const images = [...el.querySelectorAll('img')]
                    const sources = new Set(images.map(img => img.src))
                    const tracks = [...el.querySelectorAll<HTMLElement>(':scope > div')]
                    return tracks.length === 8 && sources.size >= document.querySelectorAll('.covers img').length &&
                        tracks.every(track => {
                            const style = getComputedStyle(track)
                            const posters = [...track.querySelectorAll('img')]
                            const half = posters.length / 2
                            return style.animationDirection === 'normal' && style.animationTimingFunction === 'linear' &&
                                style.animationIterationCount === 'infinite' &&
                                Math.abs(posters[half].offsetTop - track.offsetHeight / 2) <= 1 &&
                                posters.slice(0, half).every((img, i) => img.src === posters[i + half].src)
                        })
                }))
            }
            if (mobile) await click('暂停封面')
            if (!mobile) await page.setViewportSize({ width: 1920, height: 1080 })
            const proportional = await page.locator('.covers img').evaluateAll(async (images: HTMLImageElement[]) => {
                await Promise.all(images.map(image => image.decode()))
                return images.every(image => {
                    const expectedWidth = image.clientHeight * image.naturalWidth / image.naturalHeight
                    return image.clientWidth > 0 && Math.abs(image.clientWidth - expectedWidth) <= 1
                })
            })
            assert(proportional, 'Carousel posters should retain their original aspect ratios')
            const tightButtons = await page.locator('.covers button').evaluateAll(buttons => buttons.every(button => {
                const target = button.getBoundingClientRect()
                const poster = button.querySelector('img')!.getBoundingClientRect()
                return Math.abs(target.width - poster.width) < 1 && Math.abs(target.height - poster.height) < 1
            }))
            assert(tightButtons, 'Poster hover and click targets should match the visible images')
            if (!mobile) await page.setViewportSize({ width, height: 800 })
            const cover = page.locator('.covers .front img')
            const first = await cover.getAttribute('src')
            assert(first?.startsWith('/api/2026/personal/published/'))
            if (!mobile) {
                await page.waitForFunction(src => document.querySelector('.covers .front img')?.getAttribute('src') !== src,
                    first, { timeout: 8500 })
                await click('暂停封面')
                assert(await wall.locator('> div').evaluateAll(tracks =>
                    tracks.every(track => getComputedStyle(track).animationPlayState === 'paused')))
            }
            const expected = await page.locator('.covers .right img').getAttribute('src')
            await page.locator('.covers .right').click()
            assert.equal(await cover.getAttribute('src'), expected)
            assert.equal(await page.locator('.surround .backdrop img').getAttribute('src'), expected)
            await page.locator('.covers .front').click()
            assert.equal(await page.locator('.detail img').getAttribute('src'), expected)
            await page.keyboard.press('Escape')
            await page.locator('.detail').waitFor({ state: 'hidden' })
        }
        await click('分享年度海报')
        await page.keyboard.press('PageDown')
        await page.mouse.wheel(0, 230)
        const [download] = await Promise.all([page.waitForEvent('download'), click('保存图片')])
        assert(download.suggestedFilename().endsWith('.png'))
        await download.saveAs('run/poster.png')
        await click('关闭')
        await chapter('年度总览')
        if (mobile) {
            const session = await page.context().newCDPSession(page)
            async function swipe(from: number, to: number) {
                await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 160, y: from }] })
                await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 160, y: to }] })
                await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
            }
            await swipe(610, 260)
            await chapter('观看日历')
            await swipe(260, 610)
        } else {
            await page.mouse.move(500, 430)
            for (const dy of [120, 65, 32, 15, 5]) await page.mouse.wheel(0, dy)
            await chapter('观看日历')
            await page.mouse.wheel(0, -120)
        }
        await chapter('年度总览')
        await page.keyboard.press('PageDown')
        await chapter('观看日历')
        assert(await page.locator('.bars span').evaluateAll(bars =>
            bars.every(bar => getComputedStyle(bar).animationName !== 'none') &&
            getComputedStyle(bars[0]).animationDelay !== getComputedStyle(bars[1]).animationDelay))
        assert.equal(await page.locator('.time').evaluate(el => getComputedStyle(el).animationName), 'none')
        await click('下一页')
        await chapter('年度片单')
        await page.keyboard.press('ArrowDown')
        await chapter('观看时段')
        await page.keyboard.press('End')
        await chapter('播放设备')
        assert.equal(await page.locator('.pager button:not(.steps button)').count(), 0)
        await click('查看服务器年度报告')
        await page.locator('.private').waitFor()
        assert.equal(await page.getByText('查看服务器年度报告').count(), 0)
        await click('跳到播放设备')
        await chapter('播放设备')
        await click('查看我的个人年度报告')
        await page.getByText('分享年度海报').waitFor()
        assert.equal(await page.getByText('查看我的个人年度报告').count(), 0)
        await click('跳到年度总览')
        await chapter('年度总览')
        await click('服务器年度')
        await page.locator('.private').waitFor()
        await click('跳到年度片单')
        await chapter('年度片单')
        await click('剧集')
        await click('按累计时长')
        const work = page.locator('.ranking li button').nth(1)
        await work.click()
        assert.equal(await page.locator('.detail h2').textContent(), await work.locator('span').textContent())
        assert.match(await page.locator('.detail p').innerText(), /个账号/)
        if (hasCovers) {
            const src = await work.locator('img').getAttribute('src')
            assert.equal(await page.locator('.detail img').getAttribute('src'), src)
            assert.equal(await page.locator('.ranking .backdrop img').getAttribute('src'), src)
        }
        await click('关闭详情')
        await click('跳到观看日历')
        await chapter('观看日历')
        await click('看活跃账号')
        await page.locator('.bars button').first().click()
        await page.locator('.favorite').click()
        assert.match(await page.locator('.detail small').innerText(), /^1 月/)
        await click('关闭详情')
        await page.getByLabel('报告年份').selectOption('2025')
        await page.locator('.private').waitFor()
        assert.equal(page.url(), origin + '/2025')
        await page.goBack()
        await page.locator('.eyebrow').filter({ hasText: '2026' }).waitFor()
        await page.goForward()
        await page.locator('.eyebrow').filter({ hasText: '2025' }).waitFor()
        await page.reload()
        await page.locator('.eyebrow').filter({ hasText: '2025' }).waitFor()
        await click('管理报告')
        await click('生成草稿')
        await page.locator('.notice').waitFor()
        await checkLayout()
        await click('管理报告')
        await click('发布草稿')
        await page.locator('.notice').waitFor({ state: 'hidden' })
        if (mobile) {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            await page.setViewportSize({ width: 844, height: 390 })
            await click('跳到年度片单')
            await checkLayout()
            const list = page.locator('.chapter:not([inert])')
            assert.equal(await list.evaluate(el => getComputedStyle(el).transitionDuration), '0s')
            assert(await page.locator('.ranking li, .turn svg').evaluateAll(elements =>
                elements.every(el => getComputedStyle(el).animationName === 'none')))
            // A short portrait viewport can still require scrolling within a chapter.
            await page.setViewportSize({ width: 320, height: 400 })
            await checkLayout()
            await page.keyboard.press('PageDown')
            assert.equal(await list.getAttribute('aria-label'), '年度片单')
            assert(await list.evaluate(el => el.scrollTop > 0))
            await list.evaluate(el => { el.scrollTop = el.scrollHeight })
            await page.keyboard.press('PageDown')
            assert.equal(await list.getAttribute('aria-label'), '观看时段')
        }
        await page.goto(origin + '/2024')
        await page.getByText('2024 年报告尚未发布').waitFor()
        assert.equal(page.url(), origin + '/2024')
        await page.goto(origin + '/2025/')
        await page.locator('.eyebrow').filter({ hasText: '2025' }).waitFor()
        assert.equal(page.url(), origin + '/2025')
        if (!mobile) {
            let signedIn = false
            await page.route('**/api/catalog', route => signedIn
                ? route.continue()
                : route.fulfill({ status: 401, json: {} }))
            await page.route('**/api/login', route => {
                signedIn = true
                return route.fulfill({ json: { ok: true } })
            })
            await page.goto(origin + '/2025')
            await page.locator('input[name=username]').fill('demo')
            await click('登录')
            await page.locator('.eyebrow').filter({ hasText: '2025' }).waitFor()
            assert.equal(page.url(), origin + '/2025')
        }
        assert.deepEqual(errors, [])
        await page.close()
        console.log(width + 'px OK')
    }
} finally {
    await browser.close()
}
