/**
 * Host 半冒烟测试：不起服务器，直接把路由 handler 喂假 req/res。
 *
 *   node packages/theme-theresa/test/host.smoke.mjs
 *
 * 用临时 DSH_HOME，绝不碰真实设定文件。
 */
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const home = await mkdtemp(join(tmpdir(), 'theresa-smoke-'))
process.env.DSH_HOME = home

/**
 * 插件把 `Background-custom/` 建在**包目录**里（不是 DSH_HOME），
 * 所以直接导入真包会在用户的素材库里留下测试图。
 * 这里先把包复制到临时目录，再导入副本：上传、删除都只发生在副本里。
 */
const realPkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = join(home, 'pkg')
await cp(realPkg, pkg, {
  recursive: true,
  filter: (source) => !source.includes('Background-custom') && !source.includes('test'),
})

const mod = await import(pathToFileURL(join(pkg, 'lib', 'index.js')).href)

/** 收集本插件注册的路由。 */
const routes = []
const ctx = {
  effect: (fn) => {
    fn()
    return () => {}
  },
  webServer: {
    register: (route) => {
      routes.push(route)
      return () => {}
    },
  },
  logger: { info: () => {} },
}

mod.apply(ctx)
assert.deepEqual(mod.inject, ['webServer'])
assert.equal(routes.length, 1)
assert.equal(routes[0].kind, 'prefix')
assert.equal(routes[0].path, '/theresa')

const route = routes[0]

/** 发一次请求，返回 { code, headers, body }。`extraHeaders` 用于 Range / If-None-Match。 */
function call(method, url, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const res = {
      code: 0,
      headers: {},
      chunks: [],
      writeHead(code, headers) {
        this.code = code
        Object.assign(this.headers, headers ?? {})
        return this
      },
      end(chunk) {
        if (chunk !== undefined) this.chunks.push(Buffer.from(chunk))
        resolve(this)
      },
      on() {},
    }
    const req = {
      method,
      url,
      headers: { ...(extraHeaders ?? {}) },
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(body)
      },
    }
    Promise.resolve(route.handler(req, res)).catch(reject)
  })
}

const json = (res) => JSON.parse(Buffer.concat(res.chunks).toString('utf8'))

// GET /state
const state = await call('GET', '/theresa/state')
assert.equal(state.code, 200)
const snapshot = json(state)
assert.equal(snapshot.ok, true)
assert.equal(snapshot.value.enabled, true)
assert.ok(snapshot.value.backgrounds.length >= 1, '期望至少一张背景图')
assert.ok(
  snapshot.value.backgrounds.every((item) => item.url.startsWith('/theresa/background/')),
  '背景 URL 必须走本包路由',
)
assert.equal(snapshot.value.background.current, 'day.webp')
console.log(`GET /state          -> 200, ${snapshot.value.backgrounds.length} backgrounds, current=${snapshot.value.background.current}`)

// GET /backgrounds
const list = await call('GET', '/theresa/backgrounds')
assert.equal(list.code, 200)
assert.equal(json(list).value.items.length, snapshot.value.backgrounds.length)
console.log('GET /backgrounds    -> 200')

// GET /background/<file>
const image = await call('GET', '/theresa/background/day.webp')
assert.equal(image.code, 200)
assert.equal(image.headers['Content-Type'], 'image/webp')
assert.ok(image.chunks[0].length > 1000)
const etag = image.headers.ETag
console.log(`GET /background/... -> 200, ${image.chunks[0].length} bytes, ${etag}`)

// Range：<video> 靠 206 + Content-Range 判断时长与可拖动性，只回 200 会让它"没播完就结束"
const ranged = await call('GET', '/theresa/background/day.webp', undefined, { range: 'bytes=0-99' })
assert.equal(ranged.code, 206, '分段请求必须回 206')
assert.equal(ranged.chunks[0].length, 100, '只回请求的那一段')
assert.match(ranged.headers['Content-Range'], /^bytes 0-99\/\d+$/)
assert.equal(ranged.headers['Accept-Ranges'], 'bytes')
console.log(`GET + Range         -> 206, ${ranged.headers['Content-Range']}`)

const outOfRange = await call('GET', '/theresa/background/day.webp', undefined, { range: 'bytes=999999999-' })
assert.equal(outOfRange.code, 416, '越界分段必须回 416')
console.log('GET + Range 越界    -> 416')

// 条件请求 304
const cached = await new Promise((resolve) => {
  const res = {
    code: 0,
    headers: {},
    writeHead(code, headers) {
      this.code = code
      Object.assign(this.headers, headers ?? {})
      return this
    },
    end() {
      resolve(this)
    },
    on() {},
  }
  route.handler({ method: 'GET', url: '/theresa/background/day.webp', headers: { 'if-none-match': etag } }, res)
})
assert.equal(cached.code, 304)
console.log('GET + if-none-match -> 304')

// 目录穿越必须被挡住
const escape = await call('GET', '/theresa/background/..%2F..%2Fpackage.json')
assert.equal(escape.code, 404)
console.log('GET traversal       -> 404')

// POST /state：rev 对得上就写入
const write = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: snapshot.value.rev, background: { dim: 0.7 }, decoration: { petalCount: 6 } }),
)
assert.equal(write.code, 200)
const written = json(write).value
assert.deepEqual(written.background.dim, { light: 0.7, dark: 0.7 }, '单个数字的旧数据要迁移成两档同值')
assert.equal(written.decoration.petalCount, 6)
assert.equal(written.decoration.petals, true, '未提交的字段必须保留')
assert.equal(written.decoration.seal, true, '新增的装饰开关也要有默认值')
assert.equal(written.rev, snapshot.value.rev + 1)
console.log(`POST /state         -> 200, dim=${JSON.stringify(written.background.dim)}, petals=${written.decoration.petalCount}, rev=${written.rev}`)

// 旧 rev 必须被拒
const stale = await call('POST', '/theresa/state', JSON.stringify({ rev: snapshot.value.rev, background: { dim: 0.1 } }))
assert.equal(stale.code, 409)
assert.ok(json(stale).value, '409 必须把最新快照交回去')
console.log('POST 旧 rev         -> 409 + 最新快照')

// 越界值被收敛
const clamped = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: written.rev, background: { dim: 9 }, decoration: { petalCount: 99 } }),
)
const fixed = json(clamped).value
assert.deepEqual(fixed.background.dim, { light: 0.9, dark: 0.9 })
assert.equal(fixed.decoration.petalCount, 14)
console.log('POST 越界值         -> 收敛到 dim=0.9, petalCount=14')

// 明暗两档分别写入
const split = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: fixed.rev, background: { dim: { light: 0.2, dark: 0.6 } } }),
)
assert.deepEqual(json(split).value.background.dim, { light: 0.2, dark: 0.6 })
console.log('POST 分档浓度       -> { light: 0.2, dark: 0.6 }')

// 只提交一个键：另一档必须保住当前值（曾经被打回默认 45%，表现为"拖一个另一个自己跳"）
const keep = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: json(split).value.rev, background: { dim: { light: 0 } } }),
)
assert.deepEqual(
  json(keep).value.background.dim,
  { light: 0, dark: 0.6 },
  '只写 light 时 dark 必须保持 0.6',
)
console.log(`POST 单键浓度       -> { light: 0, dark: ${json(keep).value.background.dim.dark} }，另一档未被重置`)

// 欢迎页文案：这段文字会进 CSS 字符串，引号/反斜杠/换行必须被清掉
const heroWrite = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: json(keep).value.rev, hero: { headline: '  去"找\\到\n你自己吧……  ' } }),
)
const heroValue = json(heroWrite).value.hero
assert.equal(heroValue.replace, true)
assert.equal(heroValue.headline, '去找到你自己吧……', '引号/反斜杠/换行/多余空白都要清掉')
console.log(`POST 欢迎页文案     -> "${heroValue.headline}"（引号与换行已清）`)

// 固定部件（落款、开屏）不能混进可选背景
const reserved = json(keep).value.backgrounds.map((item) => item.name)
assert.ok(!reserved.some((name) => name.startsWith('signature-')), 'signature-* 不该进背景清单')
assert.ok(!reserved.some((name) => name.startsWith('opening')), 'opening* 不该进背景清单')
assert.ok(!reserved.some((name) => name.startsWith('sidebar-')), 'sidebar-* 不该进背景清单')
console.log('背景清单过滤        -> 落款 / 开屏 / 侧栏立绘都不在清单里')

// 自传背景：上传 → 出现在清单 → 能取到字节 → 能删
const ONE_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const upload = await call(
  'POST',
  '/theresa/backgrounds/upload',
  JSON.stringify({ name: 'my wallpaper.png', dataUrl: ONE_PIXEL_PNG }),
)
assert.equal(upload.code, 200)
const uploaded = json(upload).value
const mine = uploaded.backgrounds.find((item) => item.name === 'my-wallpaper.png')
assert.ok(mine, '上传后应出现在清单里，且扩展名按 mime 归一')
assert.equal(mine.origin, 'custom')
assert.equal(uploaded.background.current, 'my-wallpaper.png', '上传后应自动选中')
console.log(`POST upload         -> 200, ${mine.name} (${mine.bytes} B, ${mine.origin})`)

const serveUpload = await call('GET', `/theresa/background/${encodeURIComponent(mine.name)}`)
assert.equal(serveUpload.code, 200)
assert.equal(serveUpload.headers['Content-Type'], 'image/png')
console.log(`GET 自传图          -> 200, ${serveUpload.chunks[0].length} B`)

// 不允许的 mime
const badType = await call(
  'POST',
  '/theresa/backgrounds/upload',
  JSON.stringify({ name: 'x.svg', dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }),
)
assert.equal(badType.code, 400)
assert.equal(json(badType).error.code, 'unsupported-type')
console.log('POST 上传 svg       -> 400 unsupported-type')

// 随包发布的删不掉
const removePackage = await call('POST', '/theresa/backgrounds/remove', JSON.stringify({ name: 'day.webp' }))
assert.equal(removePackage.code, 400)
assert.equal(json(removePackage).error.code, 'not-custom')
console.log('POST 删随包图       -> 400 not-custom')

// 自传的能删
const remove = await call('POST', '/theresa/backgrounds/remove', JSON.stringify({ name: mine.name }))
assert.equal(remove.code, 200)
assert.ok(!json(remove).value.backgrounds.some((item) => item.name === mine.name), '删掉后不该还在清单里')
console.log('POST 删自传图       -> 200，清单已更新')

// 侧栏立绘：上传两张 → 都能列出 → 切换 → 删一张 → 回落
// 注意：这里一律按"相对基线"断言，并且只删自己上传的那两个名字 —— 用户真实上传的立绘不能被动到。
const FIGURE_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const baseline = json(await call('GET', '/theresa/state')).value.sidebarFigure.options.length
const baselineCurrent = json(await call('GET', '/theresa/state')).value.sidebarFigure.current
const figureA = await call('POST', '/theresa/sidebar-figure/upload', JSON.stringify({ name: 'smoke-a.png', dataUrl: FIGURE_A }))
assert.equal(figureA.code, 200)
assert.equal(json(figureA).value.sidebarFigure.options.length, baseline + 1, '上传后多一个选项')
assert.equal(json(figureA).value.sidebarFigure.current, 'smoke-a.png')
const figureB = await call('POST', '/theresa/sidebar-figure/upload', JSON.stringify({ name: 'smoke-b.png', dataUrl: FIGURE_A }))
assert.equal(json(figureB).value.sidebarFigure.options.length, baseline + 2, '再上传多一个')
assert.equal(json(figureB).value.sidebarFigure.current, 'smoke-b.png')
assert.equal((await call('GET', '/theresa/figure/smoke-a.png')).code, 200)
assert.equal((await call('GET', '/theresa/figure/sidebar-figure.webp')).code, 200)
console.log(`POST 立绘库         -> ${baseline + 2} 个选项（基线 ${baseline} + 2），缩略图可取`)
const delA = await call('POST', '/theresa/sidebar-figure/remove', JSON.stringify({ name: 'smoke-a.png' }))
assert.equal(json(delA).value.sidebarFigure.options.length, baseline + 1)
assert.equal(json(delA).value.sidebarFigure.current, 'smoke-b.png', '删的不是当前那张，选中项不变')
const delB = await call('POST', '/theresa/sidebar-figure/remove', JSON.stringify({ name: 'smoke-b.png' }))
assert.equal(json(delB).value.sidebarFigure.options.length, baseline, '回到基线')
assert.notEqual(json(delB).value.sidebarFigure.current, 'smoke-b.png', '删掉当前那张要回落')
console.log('POST 立绘删除       -> 回到基线，选中项已回落')

// 收尾：把用户原来的选中项还原（上传测试会改 current，不能留给用户）
const afterFigure = json(await call('GET', '/theresa/state')).value
if (afterFigure.sidebarFigure.current !== baselineCurrent) {
  await call(
    'POST',
    '/theresa/state',
    JSON.stringify({ rev: afterFigure.rev, figure: { current: baselineCurrent } }),
  )
}
assert.equal(json(await call('GET', '/theresa/state')).value.sidebarFigure.current, baselineCurrent)
console.log('POST 立绘测试收尾     -> 选中项已还原')

// 状态里必须带上 figure：客户端保存时以它为准，缺了会把选中的立绘写回空值
const contract = json(await call('GET', '/theresa/state')).value
assert.ok(contract.figure !== undefined, 'state 必须回传 figure')
assert.equal(typeof contract.figure.current, 'string')
assert.equal(contract.figure.current, contract.sidebarFigure.current, '两个字段必须一致')

// 构图字段的默认值与收敛
assert.equal(contract.background.fit, 'cover')
assert.deepEqual(contract.background.focus, { x: 50, y: 50 })
assert.equal(contract.background.zoom, 1)
assert.equal(contract.background.substrate, 0.25)
assert.equal(contract.decoration.glass, 1)
assert.equal(contract.decoration.clarity, 55, '通透度默认 55')
console.log('state 契约          -> figure / 构图 / 通透度齐全')

// 乱码兜底：曾被按 GBK 读过一次的文案必须回落到默认句
const mojibake = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: contract.rev, hero: { headline: '鍘绘壘鍒颁綘鑷繁鍚?.....' } }),
)
assert.equal(json(mojibake).value.hero.headline, '去找到你自己吧……', '乱码要回落到默认句')
console.log('POST 乱码文案       -> 已回落默认句')

const overClarity = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({ rev: json(mojibake).value.rev, decoration: { clarity: 999 } }),
)
assert.equal(json(overClarity).value.decoration.clarity, 100, '通透度上限 100')
console.log('POST 通透度越界     -> 收敛到 100')

const composed = await call(
  'POST',
  '/theresa/state',
  JSON.stringify({
    rev: json(overClarity).value.rev,
    background: { fit: 'contain', focus: { x: 12, y: 130 }, zoom: 9, substrate: -1 },
    decoration: { glass: 7, figureOpacity: 0.1, figureInset: 999 },
  }),
)
const fixedCompose = json(composed).value
assert.equal(fixedCompose.background.fit, 'contain')
assert.deepEqual(fixedCompose.background.focus, { x: 12, y: 100 }, '焦点要收敛到 0–100')
assert.equal(fixedCompose.background.zoom, 1.8, '缩放上限 1.8')
assert.equal(fixedCompose.background.substrate, 0)
assert.equal(fixedCompose.decoration.glass, 2)
assert.equal(fixedCompose.decoration.figureOpacity, 0.3)
assert.equal(fixedCompose.decoration.figureInset, 120)
console.log('POST 构图越界       -> 全部收敛到合法区间')

// 同名上传不能覆盖已有文件：第二次必须改名
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const first = await call('POST', '/theresa/backgrounds/upload', JSON.stringify({ name: 'dup.png', dataUrl: png }))
assert.equal(json(first).renamed, false)
const second = await call('POST', '/theresa/backgrounds/upload', JSON.stringify({ name: 'dup.png', dataUrl: png }))
assert.equal(json(second).renamed, true, '同名上传必须另存')
assert.equal(json(second).name, 'dup-2.png')
console.log(`POST 同名上传       -> 另存为 ${json(second).name}`)

// 侧栏立绘
const figureAsset = await call('GET', '/theresa/sidebar-figure')
assert.equal(figureAsset.code, 200)
assert.equal(figureAsset.headers['Content-Type'], 'image/webp')
assert.ok(figureAsset.chunks[0].length > 5000)
console.log(`GET 侧栏立绘        -> 200, ${(figureAsset.chunks[0].length / 1024).toFixed(1)} KB`)

// 书法字体子集：必须是合法 woff2
const fontAsset = await call('GET', '/theresa/headline-font')
assert.equal(fontAsset.code, 200)
assert.equal(fontAsset.headers['Content-Type'], 'font/woff2')
assert.equal(fontAsset.chunks[0].subarray(0, 4).toString('latin1'), 'wOF2', '必须是合法的 woff2')
console.log(`GET 书法字体        -> 200, ${fontAsset.chunks[0].length} bytes (wOF2)`)

// 开屏动画与它的首帧
const opening = await call('GET', '/theresa/opening')
assert.equal(opening.code, 200)
assert.equal(opening.headers['Content-Type'], 'video/mp4')
assert.ok(opening.chunks[0].length > 1_000_000, '开屏视频应当有体量')
console.log(`GET /opening        -> 200, ${(opening.chunks[0].length / 1024 / 1024).toFixed(1)} MB`)

const poster = await call('GET', '/theresa/opening/poster')
assert.equal(poster.code, 200)
assert.equal(poster.headers['Content-Type'], 'image/webp')
console.log(`GET /opening/poster -> 200, ${poster.chunks[0].length} bytes`)

// 开屏文件不能混进"可选背景"
const names = snapshot.value.backgrounds.map((item) => item.name)
assert.ok(!names.some((name) => name.startsWith('opening')), 'opening* 不该出现在背景清单里')
assert.equal(snapshot.value.opening.hasOpening, true)
assert.equal(snapshot.value.opening.enabled, true)
console.log(`state.opening       -> hasOpening=${snapshot.value.opening.hasOpening}, oncePerSession=${snapshot.value.opening.oncePerSession}`)

// 开屏开关也能写回（上传统统会推进 rev，所以现取一次最新值）
const latestRev = json(await call('GET', '/theresa/state')).value.rev
const toggled = await call('POST', '/theresa/state', JSON.stringify({ rev: latestRev, opening: { enabled: false } }))
assert.equal(toggled.code, 200)
assert.equal(json(toggled).value.opening.enabled, false)
assert.equal(json(toggled).value.opening.oncePerSession, true, '未提交的开屏字段必须保留')
assert.equal(json(toggled).value.opening.sound, false, '开屏音乐默认关闭')
console.log('POST 关开屏         -> 200, enabled=false, oncePerSession 保留, sound=false')

// 落款素材：白名单内的四个文件才给
const sigInk = await call('GET', '/theresa/signature/signature-cn-ink.png')
assert.equal(sigInk.code, 200)
assert.equal(sigInk.headers['Content-Type'], 'image/png')
console.log(`GET 落款(中/墨)     -> 200, ${sigInk.chunks[0].length} bytes`)

const sigGold = await call('GET', '/theresa/signature/signature-en-gold.png')
assert.equal(sigGold.code, 200)
console.log(`GET 落款(英/金)     -> 200, ${sigGold.chunks[0].length} bytes`)

assert.equal((await call('GET', '/theresa/signature/..%2Fopening.mp4')).code, 404)
assert.equal((await call('GET', '/theresa/signature/day.webp')).code, 404)
assert.equal(snapshot.value.signature.available, true)
console.log('GET 落款白名单      -> 越界/非白名单 404，state.signature.available=true')

// 未知路由
assert.equal((await call('GET', '/theresa/nope')).code, 404)
console.log('GET 未知路由        -> 404')

await rm(home, { recursive: true, force: true })
console.log('\nhost.smoke: 全部通过')
