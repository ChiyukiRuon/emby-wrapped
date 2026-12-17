import type { Summary } from '../statistics/index.ts'

export type Catalog = {
    name: string
    admin: boolean
    demo: boolean
    currentYear: number
    published: number[]
    drafts: number[]
    packages?: { year: number, version: string, active: boolean }[]
}

export type Snapshot = {
    report: Summary
    year: number
    created: string
    source: 'demo' | 'export' | 'plugin'
    timeZone: string
    version: number
    complete: boolean
    previous?: Pick<Summary, 'seconds' | 'users'>
    covers?: Record<string, string>
}

export type ReportMessage = {
    snapshot: Snapshot
    draft: boolean
    serverReportUrl?: string
}

export type ReportProps = ReportMessage & { switchReport?: () => void }
