import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build, transformWithEsbuild } from 'vite'
import { zipSync } from 'fflate'

const [, , mode, year, version] = process.argv
const portal = mode === 'plugin'
if (!portal && (mode !== 'pack' || !/^20\d{2}$/.test(year) || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))) {
    throw new Error('用法 pnpm build:pack 2026 1.0.0')
}

const keyPath = process.env.WRAPPED_SIGNING_KEY || '.wrapped-keys/private.pem'
if (!process.env.WRAPPED_SIGNING_KEY && !existsSync(keyPath)) {
    mkdirSync('.wrapped-keys', { recursive: true, mode: 0o700 })
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
    writeFileSync(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 })
    console.warn('首次构建已生成本地签名私钥，请安全备份', keyPath)
}
const key = readFileSync(keyPath)
const publicKey = createPublicKey(key)
if (publicKey.asymmetricKeyType !== 'rsa' || (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('签名密钥需要至少 2048 位 RSA')
}

// Both entry points must be self-contained. No relative links, CDN or runtime chunks.
const builds = await build({
    configFile: false,
    mode: portal ? 'emby-plugin' : 'production',
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
        write: false,
        lib: {
            entry: resolve(portal ? 'apps/plugin/main.tsx' : 'reports/' + year + '/entry.tsx'),
            formats: ['iife'], name: 'Wrapped'
        }
    }
})
const result = Array.isArray(builds) ? builds[0] : builds
if (!('output' in result)) throw new Error('构建输出异常')
const chunks = result.output.filter(file => file.type === 'chunk')
const styles = result.output.filter(file => file.type === 'asset').filter(file => file.fileName.endsWith('.css'))
if (chunks.length !== 1 || styles.length !== 1 || result.output.length !== 2) throw new Error('请将所有资源内联')
const js = chunks[0].code.replace(/<\/script/gi, '<\\/script')
const html = Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    (portal ? '<meta name="emby-server-id" content="__EMBY_SERVER_ID__">' : '') +
    '<title>Emby Wrapped · 年度观影报告</title><style>' + styles[0].source +
    '</style><body style="margin:0"><div id="root"></div><script>' + js + '</script></body></html>')

if (portal) {
    const dir = 'plugins/emby/obj/portal/'
    mkdirSync(dir, { recursive: true })
    for (const name of ['menu', 'banner']) {
        const file = 'apps/plugin/' + name + '.ts'
        const script = await transformWithEsbuild(readFileSync(file, 'utf8'), file, { loader: 'ts', target: 'es2020' })
        writeFileSync(dir + name + '.js', script.code)
    }
    writeFileSync(dir + 'index.html', html)
    writeFileSync(dir + 'public.pem', publicKey.export({ type: 'spki', format: 'pem' }))
} else {
    const manifest = Buffer.from(JSON.stringify({
        year: Number(year), version, api: 1, schema: 1, scopes: ['personal', 'server'],
        entry: 'index.html', sha256: createHash('sha256').update(html).digest('hex')
    }))
    const zip = zipSync({
        'manifest.json': manifest,
        'manifest.sig': sign('sha256', manifest, key),
        'index.html': html
    }, { mtime: new Date(2000, 0, 1) })
    if (zip.length > 8 * 1024 * 1024 || html.length > 16 * 1024 * 1024) throw new Error('年度包超过大小限制')
    mkdirSync('artifacts', { recursive: true })
    const path = 'artifacts/emby-wrapped-' + year + '-' + version + '.zip'
    writeFileSync(path, zip)
    console.log(path, createHash('sha256').update(zip).digest('hex'))
}
