import type { Scope } from '../../packages/statistics/index.ts'

export function reportRoute(plugin: boolean, { pathname, search }: Pick<Location, 'pathname' | 'search'> = location) {
    if (!plugin) {
        const match = /^\/([1-9]\d{3})\/?$/.exec(pathname)
        return { year: match ? Number(match[1]) : undefined, server: false, base: '' }
    }
    const match = /\/wrapper\/([1-9]\d{3})(\/server)?\/?$/i.exec(pathname)
    const legacyYear = new URLSearchParams(search).get('year')
    const base = match ? pathname.slice(0, match.index) : pathname.replace(/\/Wrapped\/Index\/?$/i, '')
    return {
        year: match ? Number(match[1]) : legacyYear && /^[1-9]\d{3}$/.test(legacyYear) ? Number(legacyYear) : undefined,
        server: !!match?.[2],
        base
    }
}

export function reportPath(plugin: boolean, base: string, year: number, scope: Scope) {
    if (!plugin) return '/' + year
    return base + '/wrapper/' + year + (scope === 'server' ? '/server' : '')
}

export function apiBase(base: string) {
    return /\/emby$/i.test(base) ? base + '/' : base + '/emby/'
}
