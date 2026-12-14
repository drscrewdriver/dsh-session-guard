/**
 * star-row-copy.ts 测试：面板 star 快车道行的 DOM 契约。
 *
 * 该文件是 _tools/star-row/sync.mjs 生成的副本（按仓烘焙 REPO_URL / STAR_NS /
 * STAR_VARIANT），但不变量仍须可断：页脚版本跟随 package.json（过期烘焙即红）、
 * 样式只注入一次、star / issue 胶囊指向本仓的新标签页、10 语取词跟 <html lang>
 * 前缀、旧键加载即清、只有「我已支持」才写 v4 键并收敛。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mountStarRow } from '../src/client/star-row-copy.ts'
import { createFakeDocument, findBy, makeStorage, withGlobals } from './lib/fake-dom.mjs'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const REPO_URL = 'https://github.com/drscrewdriver/dsh-session-guard'
const V4_KEY = 'dsh.star.session-guard.v4.supported'

test('mountStarRow：S 档页脚版本号跟随 package.json，而非过期烘焙', () => {
  const doc = createFakeDocument({ lang: 'en' })
  const row = withGlobals({ document: doc }, () => mountStarRow(doc))
  assert.equal(row.className, 'dsh-star-foot')
  const ver = findBy(row, (n) => n.className === 'dsh-star-ver')
  assert.equal(ver.length, 1, '版本徽标唯一')
  assert.equal(ver[0].textContent, 'v' + PKG.version)
})

test('mountStarRow：页脚样式只注入一次（重复挂载幂等）', () => {
  const doc = createFakeDocument({ lang: 'en' })
  withGlobals({ document: doc }, () => {
    mountStarRow(doc)
    mountStarRow(doc)
  })
  // 行样式 + 页脚样式各一个，重复挂载不叠加
  assert.equal(doc.head.children.length, 2, '样式标签不叠加')
  const rowStyle = doc.getElementById('dsh-star-row-style')
  const footStyle = doc.getElementById('dsh-star-foot-style')
  assert.ok(rowStyle !== null, '行样式已注入')
  assert.ok(footStyle !== null, '页脚样式已注入')
  assert.match(footStyle.textContent, /\.dsh-star-btn\{/)
  assert.equal(doc.nodes.filter((n) => n.id === 'dsh-star-foot-style' || n.id === 'dsh-star-row-style').length, 2)
})

test('star / issue 动作：链接指向本仓与 issues/new，均新标签页', () => {
  const doc = createFakeDocument({ lang: 'zh-CN' })
  const row = withGlobals({ document: doc }, () => mountStarRow(doc))
  const links = findBy(row, (n) => n.tagName === 'A' && n.className === 'dsh-star-btn')
  assert.equal(links.length, 2, 'star + issue 两个描边胶囊')
  const star = links.find((n) => n.href === REPO_URL)
  assert.ok(star, 'star 胶囊指向 REPO_URL')
  assert.equal(star.target, '_blank')
  assert.equal(star.rel, 'noopener noreferrer')
  const issue = links.find((n) => n.href === REPO_URL + '/issues/new')
  assert.ok(issue, 'issue 胶囊指向 /issues/new')
})

test('10 语取词：<html lang> 前缀决定页脚语言，认不出落 en', () => {
  const ja = createFakeDocument({ lang: 'ja-JP' })
  const jaRow = withGlobals({ document: ja }, () => mountStarRow(ja))
  const jaAsk = findBy(jaRow, (n) => n.className === 'dsh-star-ask')
  assert.ok(jaAsk.some((n) => n.textContent === 'お役に立っていますか？'), 'ja 问句')
  const jaSupport = findBy(jaRow, (n) => n.tagName === 'BUTTON' && n.className.indexOf('dsh-star-support') >= 0)
  assert.equal(jaSupport[0].textContent, 'サポートしました')

  const xx = createFakeDocument({ lang: 'xx-YY' })
  const xxRow = withGlobals({ document: xx }, () => mountStarRow(xx))
  const xxAsk = findBy(xxRow, (n) => n.className === 'dsh-star-ask')
  assert.ok(xxAsk.some((n) => n.textContent === 'Finding it useful?'), '未知语种落 en')
})

test('旧键加载即清：v3.supported / v2.dismissed / v1 dismissed 不迁移', () => {
  const storage = makeStorage({
    'dsh.star.session-guard.v3.supported': '1',
    'dsh.star.session-guard.v2.dismissed': '1',
    'dsh.star.session-guard.dismissed': '1',
  })
  const doc = createFakeDocument({ lang: 'en' })
  withGlobals({ document: doc, localStorage: storage }, () => mountStarRow(doc))
  assert.equal(storage.getItem('dsh.star.session-guard.v3.supported'), null)
  assert.equal(storage.getItem('dsh.star.session-guard.v2.dismissed'), null)
  assert.equal(storage.getItem('dsh.star.session-guard.dismissed'), null)
  assert.equal(storage.getItem(V4_KEY), null, '读旧键不等于已支持')
})

test('只有「我已支持」写 v4 键并收敛成仓库地址 + issue', () => {
  const storage = makeStorage()
  const doc = createFakeDocument({ lang: 'en' })
  const row = withGlobals({ document: doc, localStorage: storage }, () => mountStarRow(doc))
  const buttons = findBy(row, (n) => n.tagName === 'BUTTON')
  assert.equal(buttons.length, 1, '只有一个确认按钮')
  assert.equal(storage.getItem(V4_KEY), null, '挂载不自动写支持')
  withGlobals({ localStorage: storage }, () => {
    for (const link of findBy(row, (n) => n.tagName === 'A')) {
      for (const fn of link.listeners.click || []) fn()
    }
  })
  assert.equal(storage.getItem(V4_KEY), null, '⭐ / 💬 只跳转，不收敛')

  withGlobals({ localStorage: storage }, () => {
    for (const fn of buttons[0].listeners.click || []) fn()
  })
  assert.equal(storage.getItem(V4_KEY), '1')

  const next = createFakeDocument({ lang: 'en' })
  const collapsed = withGlobals({ document: next, localStorage: storage }, () => mountStarRow(next))
  assert.equal(collapsed.className, 'dsh-star-foot-collapsed')
  assert.equal(findBy(collapsed, (n) => n.tagName === 'BUTTON').length, 0, '收敛后按钮消失')
  const repoLink = findBy(collapsed, (n) => n.className === 'dsh-star-row')
  assert.equal(repoLink.length, 1)
  assert.equal(repoLink[0].href, REPO_URL)
  assert.equal(repoLink[0].dataset.starNs, 'session-guard')
})
