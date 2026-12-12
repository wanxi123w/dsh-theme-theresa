/**
 * 「遮挡层清理」的行为测试：用一条假 DOM 链验证
 *   · 主列祖先链上的不透明底色会被清成 transparent（inline，重要级）
 *   · backdrop-filter 会被关掉
 *   · 卸载时按原值还原
 *
 *   node packages/theme-theresa/test/overlay.smoke.mjs
 *
 * 这是纯逻辑验证，不代表真实界面观感。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const CLIENT = new URL('../lib/client.js', import.meta.url)

function element(tag = 'div', props = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    className: props.className ?? '',
    dataset: {},
    style: {
      values: {},
      priorities: {},
      getPropertyValue(name) { return this.values[name] ?? '' },
      getPropertyPriority(name) { return this.priorities[name] ?? '' },
      setProperty(name, value, priority = '') {
        this.values[name] = value
        this.priorities[name] = priority
      },
      removeProperty(name) {
        delete this.values[name]
        delete this.priorities[name]
      },
    },
    children: [],
    childElementCount: 0,
    textContent: '',
    parentElement: null,
    append(...nodes) {
      for (const child of nodes) this.appendChild(child)
    },
    appendChild(child) {
      child.parentElement = this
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
    // 必须真的从父节点摘掉：setPetals 靠 childElementCount 收敛，
    // 空实现的 remove() 会让"减到 0 片"变成死循环。
    remove() {
      const parent = this.parentElement
      if (parent === null) return
      parent.children = parent.children.filter((item) => item !== this)
      parent.childElementCount = parent.children.length
      this.parentElement = null
    },
    getBoundingClientRect() {
      return { width: 260, height: 800, top: 0, left: 0, right: 260, bottom: 800 }
    },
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
    ...props,
  }
  return node
}

// 结构：html > body > shell（白纱 + 模糊）> column（主列）
const body = element('body')
const shell = element('main', { __bg: 'rgba(255, 253, 251, 0.82)', __backdrop: 'blur(18px)' })
const column = element('div', { className: 'chat', __bg: 'rgba(255, 255, 255, 0.7)' })
shell.appendChild(column)
body.appendChild(shell)
shell.style.setProperty('background-color', 'rgba(255, 253, 251, .82)')
shell.style.setProperty('backdrop-filter', 'blur(18px)', 'important')

globalThis.document = {
  body,
  head: element('head'),
  documentElement: element('html'),
  createElement: (tag) => element(tag),
  querySelector: (selector) => (selector === '[data-slot="conversation"]' ? column : null),
  addEventListener() {},
  removeEventListener() {},
}
globalThis.window = {
  __ModuleLoader__: { load: (registration) => (globalThis.__theresaRegistration = registration) },
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: (el) => ({
    backgroundColor: el.__bg ?? 'transparent',
    backdropFilter: el.__backdrop ?? 'none',
    filter: 'none',
    opacity: '1',
    webkitBackdropFilter: 'none',
  }),
}
globalThis.sessionStorage = { getItem: () => '1', setItem() {} }
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
}
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
}

const state = {
  ok: true,
  value: {
    rev: 3,
    enabled: true,
    background: {
      current: 'day.webp',
      dim: { light: 0, dark: 0 },
      fit: 'cover',
      focus: { x: 50, y: 50 },
      zoom: 1,
      substrate: 0,
    },
    decoration: {
      petals: false,
      petalCount: 0,
      crownMark: true,
      heroCrown: true,
      seal: true,
      sealLatin: true,
      frame: true,
      figure: true,
      figureScale: 1,
      glass: 0,
      clarity: 100,
      figureOpacity: 0.6,
      figureInset: 0,
    },
    opening: { enabled: false, oncePerSession: true, sound: false, hasOpening: false, posterUrl: null },
    backgrounds: [{ name: 'day.webp', url: '/theresa/background/day.webp', bytes: 1, origin: 'package' }],
    signature: { available: false },
    sidebarFigure: { current: '', custom: false, version: 0, options: [] },
    figure: { current: '' },
    hero: { replace: true, headline: '去找到你自己吧……' },
  },
}
globalThis.fetch = async () => ({ json: async () => state })

const reactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  Fragment: 'Fragment',
}

const source = await readFile(CLIENT, 'utf8')
new Function(source)()
const exports = globalThis.__theresaRegistration.factory(() => reactStub)

const disposers = []
const registered = []
exports.apply({
  effect: (fn) => {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  slots: {
    inject: () => () => {},
    register: (options) => {
      registered.push(options)
      return () => {}
    },
  },
})

// 等 load() 与 120ms 的防抖跑完
await new Promise((resolve) => setTimeout(resolve, 400))

assert.equal(
  shell.style.values['background-color'],
  'transparent',
  '主列祖先上的白纱必须被清掉',
)
assert.equal(shell.style.values['backdrop-filter'], 'none', 'backdrop-filter 必须关掉')
assert.equal(column.style.values['background-color'], 'transparent', '主列自身的底色也要清')
console.log('清理          -> 祖先链上的底色与 backdrop 都已清成 transparent')

for (const dispose of disposers) {
  try {
    dispose()
  } catch (error) {
    console.warn('dispose failed', error)
  }
}
assert.equal(shell.style.getPropertyValue('background-color'), 'rgba(255, 253, 251, .82)', '卸载后必须还原本地底色')
assert.equal(shell.style.getPropertyValue('backdrop-filter'), 'blur(18px)', '卸载后必须还原 backdrop-filter')
assert.equal(shell.style.getPropertyPriority('backdrop-filter'), 'important', '卸载后还原原来的优先级')
console.log('还原          -> 卸载后内联样式已撤回')

console.log('\noverlay.smoke: 全部通过')
