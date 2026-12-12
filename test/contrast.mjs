/**
 * 可读性自检：把 client.js 里写下的 token 抠出来，做 alpha 合成后算 WCAG 对比度。
 *
 *   node packages/theme-theresa/test/contrast.mjs
 *
 * 为什么需要它：面板是半透明的，真正的底色 = 半透明面板 composited 到背景图之上。
 * 背景图我们控制不了像素，所以按"最不利的角落"取两个极端底色：
 * 浅色侧取最亮（纯白）与最暗（深灰，比如她的黑领口）；
 * 深色侧取最暗（页面底色）与最亮（夜里那张图的白鸽 / 彩窗）。
 * 文字本身是满不透明画在面板上的，所以对比度只看"面板合成后的底色"。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const CLIENT = new URL('../lib/client.js', import.meta.url)
const source = await readFile(CLIENT, 'utf8')

/**
 * 从 `const NAME = [ ['--token','值'], ... ]` 里取出 token 表。
 *
 * 大面铺底现在写成 `alphaMix('#FFFDFB', 72)`（运行时 = color-mix + 通透度乘子），
 * 这里按默认通透度把它折算成等价的 rgba，才能继续算对比度。
 */
const CLARITY = 55
const ALPHA_SCALE = 1.12 - (CLARITY / 100) * 0.34

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function tokensOf(name) {
  const start = source.indexOf(`const ${name} = [`)
  if (start < 0) throw new Error(`array not found: ${name}`)
  const end = source.indexOf('\n    ];', start)
  const body = source.slice(start, end)
  const map = new Map()
  for (const match of body.matchAll(/\['(--dsw-[a-z0-9-]+)',\s*'([^']+)'\]/g)) {
    map.set(match[1], match[2])
  }
  for (const match of body.matchAll(/\['(--dsw-[a-z0-9-]+)',\s*alphaMix\('(#[0-9A-Fa-f]{6})',\s*(\d+)\)\]/g)) {
    const [r, g, b] = hexToRgb(match[2])
    const alpha = (Number(match[3]) / 100) * ALPHA_SCALE
    map.set(match[1], `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(4)})`)
  }
  if (map.size === 0) throw new Error(`no tokens parsed from ${name}`)
  return map
}

const LIGHT = tokensOf('ALIAS_LIGHT')
const DARK = tokensOf('ALIAS_DARK')

// ── 颜色工具 ─────────────────────────────────────────────────────────────
function parse(value) {
  const text = value.trim()
  let m = /^#([0-9a-f]{3})$/i.exec(text)
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16)).concat(1)
  m = /^#([0-9a-f]{6})$/i.exec(text)
  if (m) {
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  m = /^#([0-9a-f]{8})$/i.exec(text)
  if (m) {
    const n = parseInt(m[1], 16)
    return [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, (n & 255) / 255]
  }
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(text)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
  throw new Error(`unparsable colour: ${value}`)
}

/** 把半透明前景合成到不透明背景上。 */
function over(front, back) {
  const [fr, fg, fb, fa] = parse(front)
  const [br, bg, bb] = parse(back)
  return [fr * fa + br * (1 - fa), fg * fa + bg * (1 - fa), fb * fa + bb * (1 - fa), 1]
}

function luminance(rgb) {
  const [r, g, b] = rgb.slice(0, 3).map((channel) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(front, back) {
  const a = luminance(parse(front))
  const b = luminance(back)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

// ── 检查表 ───────────────────────────────────────────────────────────────
// underlay 是"最不利的背景像素"。浅色侧两种：纯白底与深色头发；深色侧两种：
// 页面墨底与画面上最亮的白鸽。
const CASES = [
  { name: '浅/正文 压纯白', tokens: LIGHT, fg: '--dsw-alias-label-primary', panel: '--dsw-alias-bg-layer-1', under: '#FFFFFF', min: 7 },
  { name: '浅/正文 压深发', tokens: LIGHT, fg: '--dsw-alias-label-primary', panel: '--dsw-alias-bg-layer-1', under: '#3A3340', min: 4.5 },
  { name: '浅/次文 压纯白', tokens: LIGHT, fg: '--dsw-alias-label-secondary', panel: '--dsw-alias-bg-layer-1', under: '#FFFFFF', min: 4.5 },
  { name: '浅/次文 压深发', tokens: LIGHT, fg: '--dsw-alias-label-secondary', panel: '--dsw-alias-bg-layer-1', under: '#3A3340', min: 4.5 },
  { name: '浅/侧栏文字', tokens: LIGHT, fg: '--dsw-alias-label-primary', panel: '--dsw-specific-sidebar-fill', under: '#FFFFFF', min: 7 },
  { name: '浅/品牌按钮字', tokens: LIGHT, fg: '--dsw-alias-brand-text', panel: '--dsw-alias-brand-primary', under: '#FFFFFF', min: 4.5 },
  { name: '暗/正文 压墨底', tokens: DARK, fg: '--dsw-alias-label-primary', panel: '--dsw-alias-bg-layer-1', under: '#14111B', min: 7 },
  { name: '暗/正文 压白鸽', tokens: DARK, fg: '--dsw-alias-label-primary', panel: '--dsw-alias-bg-layer-1', under: '#9AA0A6', min: 4.5 },
  { name: '暗/次文 压墨底', tokens: DARK, fg: '--dsw-alias-label-secondary', panel: '--dsw-alias-bg-layer-1', under: '#14111B', min: 4.5 },
  { name: '暗/次文 压白鸽', tokens: DARK, fg: '--dsw-alias-label-secondary', panel: '--dsw-alias-bg-layer-1', under: '#9AA0A6', min: 4.5 },
  { name: '暗/侧栏文字', tokens: DARK, fg: '--dsw-alias-label-primary', panel: '--dsw-specific-sidebar-fill', under: '#14111B', min: 7 },
  { name: '暗/品牌按钮字', tokens: DARK, fg: '--dsw-alias-brand-text', panel: '--dsw-alias-brand-primary', under: '#14111B', min: 4.5 },
]

let failed = 0
for (const item of CASES) {
  const fg = item.tokens.get(item.fg)
  const panel = item.tokens.get(item.panel)
  if (fg === undefined || panel === undefined) {
    console.error(`MISS  ${item.name}: token 缺失 (${item.fg} / ${item.panel})`)
    failed += 1
    continue
  }
  const backdrop = over(panel, item.under)
  const ratio = contrast(fg, backdrop)
  const ok = ratio >= item.min
  if (!ok) failed += 1
  const hex = `#${backdrop
    .slice(0, 3)
    .map((c) => Math.round(c).toString(16).padStart(2, '0'))
    .join('')}`
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${item.name.padEnd(16)} ${ratio.toFixed(2)}:1  (需 ≥${item.min}, 合成底 ${hex})`)
}

assert.equal(failed, 0, `${failed} 项对比度不达标`)
console.log('\ncontrast: 全部通过')
