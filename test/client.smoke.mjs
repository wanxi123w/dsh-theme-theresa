/**
 * 客户端半冒烟测试：不启浏览器，用极简 DOM 桩把 factory 和 apply 真跑一遍。
 *
 *   node packages/theme-theresa/test/client.smoke.mjs
 *
 * 目的：捕捉"模块 import 阶段就抛"这类错误——它们会让 DSH Desktop 直接进恢复模式，
 * 而浏览器里只能看到一句被脱敏的 `import failed: xxx is not a function`。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const CLIENT = new URL('../lib/client.js', import.meta.url)

/** 一个够用的元素桩。 */
function element(tag = 'div') {
  const node = {
    tagName: tag,
    className: '',
    dataset: {},
    style: {
      values: {},
      setProperty(name, value) {
        this.values[name] = value
      },
      removeProperty(name) {
        delete this.values[name]
      },
    },
    children: [],
    childElementCount: 0,
    textContent: '',
    append(...nodes) {
      for (const node of nodes) this.appendChild(node)
    },
    appendChild(child) {
      this.children.push(child)
      this.childElementCount = this.children.length
      return child
    },
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child)
      this.childElementCount = this.children.length
    },
    get lastElementChild() {
      return this.children[this.children.length - 1] ?? null
    },
    getBoundingClientRect() {
      return { width: 260, height: 800, top: 0, left: 0, right: 260, bottom: 800 }
    },
    remove() {},
    setAttribute(name, value) {
      this.dataset[name] = value
    },
    removeAttribute(name) {
      delete this.dataset[name]
    },
    hasAttribute(name) {
      return name in this.dataset
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null
    },
  }
  return node
}

const body = element('body')
const head = element('head')

globalThis.document = {
  body,
  head,
  documentElement: element('html'),
  createElement: (tag) => element(tag),
  querySelector: () => null,
  addEventListener() {},
  removeEventListener() {},
}
globalThis.window = {
  __ModuleLoader__: { load: (registration) => (globalThis.__theresaRegistration = registration) },
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  removeEventListener() {},
}
let respondWithSettings
globalThis.fetch = () => new Promise((resolve) => { respondWithSettings = resolve })
globalThis.sessionStorage = { getItem: () => null, setItem() {} }
/** 侧栏宽度实测用到的两个观察器：这里给空实现，只验证不抛错。 */
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
}
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
}

/** 只实现本模块用到的 React 表面。 */
const reactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  Fragment: 'Fragment',
}

const source = await readFile(CLIENT, 'utf8')
assert.equal(typeof source, 'string')

// 1) 执行模块体：只应登记一个 factory，不应抛错
new Function(source)()
const registration = globalThis.__theresaRegistration
assert.ok(registration, '模块必须向 __ModuleLoader__ 登记 factory')
assert.equal(registration.id, '@local/dsh-theme-theresa')
console.log('模块体        -> 已登记 factory，未抛错')

// 2) 执行 factory：这里是 import failed 类错误的真正现场
const exports = registration.factory(() => reactStub)
assert.equal(typeof exports.apply, 'function')
assert.deepEqual(exports.inject, ['slots'])
console.log('factory       -> 产出 apply / inject，未抛错')

// 3) 执行 apply：用假 ctx 把 effect 与槽位注册都跑一遍
const effects = []
const slots = []
const ctx = {
  effect: (fn, label) => {
    const dispose = typeof fn === 'function' ? fn() : undefined
    effects.push({ label, dispose })
    return dispose
  },
  inject: (deps, fn) => {
    fn({ effect: (inner) => effects.push({ label: 'nested', dispose: inner() }), theme: {}, get: () => undefined })
  },
  slots: {
    inject: (slot, fn) => {
      effects.push({ label: `inject:${slot}`, dispose: fn() })
      return () => {}
    },
    register: (options, component) => {
      slots.push({ options, component })
      return () => {}
    },
  },
}

exports.apply(ctx)
console.log(`apply         -> ${effects.length} 个 effect、${slots.length} 个槽位注册，未抛错`)
assert.ok(effects.length >= 2, '样式表与作用域各应有一个 effect')
assert.ok(slots.some((entry) => entry.options.name === 'settings.section'), '设置页应立即注册')
assert.equal(slots.filter((entry) => entry.options.name.endsWith('brand.mark')).length, 0,
  '已保存的开关尚未读出时，两个徽记槽位都必须留给宿主')

respondWithSettings({
  json: async () => ({
    ok: true,
    value: {
      enabled: true,
      background: { current: '', dim: { light: 0.12, dark: 0.18 }, substrate: 0.25 },
      decoration: { petals: true, petalCount: 8, clarity: 55, glass: 1 },
    },
  }),
})
await new Promise(setImmediate)

// 4) 槽位里最重要的两个必须在（其余允许因宿主占位被跳过）
const ids = slots.map((entry) => entry.options.name)
assert.ok(ids.includes('settings.section'), '设置页必须注册')
assert.ok(ids.includes('conversation.hero.brand.mark'), '欢迎页徽记必须注册')
console.log(`槽位          -> ${ids.join(', ')}`)

// 5) 每个组件都渲染一次：渲染期错误同样会让 boot 失败
for (const entry of slots) {
  const rendered = entry.component({ size: 26 })
  assert.ok(rendered, `${entry.options.name} 的组件必须能渲染`)
}
console.log('组件渲染      -> 全部通过')

// 6) 投影：构图 / 玻璃 / 阅读衬底的变量必须真的写到 body 上
assert.equal(body.dataset['data-tre-fit'], 'cover', '默认铺满')
assert.equal(body.dataset['data-tre-glass'], '1', '默认标准玻璃')
assert.equal(body.style.values['--tre-focus-x'], '50%')
assert.equal(body.style.values['--tre-focus-y'], '50%')
assert.equal(body.style.values['--tre-bg-zoom'], '1')
assert.equal(body.style.values['--tre-read-strength'], '0.25')
assert.equal(body.style.values['--tre-figure-o'], '0.62')
// 通透度 55 → 乘子 1.12 - .55*0.34 = .933
assert.equal(body.style.values['--tre-alpha-scale'], '0.933', '通透度必须投影成 alpha 乘子')
console.log('投影          -> fit / glass / focus / zoom / substrate / alpha / figure 变量齐备')

// 7) 样式表里必须有关键的新规则（防止构建时被剪掉）
const style = head.children.find((node) => node.tagName === 'style')
assert.ok(style, '样式表必须挂到 head')
for (const rule of ['.tre-bg-read', '--tre-read-strength', 'data-tre-glass', '--tre-bg-zoom', 'color-mix', '--tre-alpha-scale']) {
  assert.ok(style.textContent.includes(rule), `样式表缺少 ${rule}`)
}
assert.ok(style.textContent.includes('.tre-hero-sprig'), '欢迎页需包含花枝样式')
assert.ok(style.textContent.includes('.tre-preview'), '设置页需包含背景预览样式')
assert.ok(
  style.textContent.includes('background-color: transparent'),
  '画布级容器必须显式透明（NEXT 把 bg-layer-1 铺到了整列上）',
)
console.log('样式表        -> 阅读衬底 / 玻璃 / 构图 / 背景预览 / 欢迎页花枝 都在')

// 8) 已保存的开关开启时，读完配置后注册两个徽记。
const marks = slots.filter((entry) => entry.options.name.endsWith('brand.mark'))
assert.equal(marks.length, 2, '应注册两个徽记')
assert.ok(marks.every((entry) => entry.options.priority < -1), '徽记需要避开旧主题占用的优先级')
console.log(`徽记槽位      -> 配置读取后注册 ${marks.length} 个`)

// 9) 卸载：effect 的 disposer 必须能安全执行
for (const effect of effects) {
  if (typeof effect.dispose === 'function') effect.dispose()
}
console.log('卸载          -> disposer 全部可执行')

console.log('\nclient.smoke: 全部通过')
