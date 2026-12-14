/**
 * guide.tsx 测试：九插件共用首次引导件的语言归一 / 取词回退 / 跳过标记。
 *
 * guide.tsx 是 _tools/guide-kit/sync.mjs 生成的副本，node 无法对 JSX 做类型擦除，
 * 所以本套件用仓内 devDependency typescript 把它编译成纯 JS（剥掉只在组件体里
 * 使用的 react 导入），再从 data: URL 动态 import，对导出函数的真实行为下断言。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { makeStorage, withGlobals } from './lib/fake-dom.mjs'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const SOURCE = readFileSync(join(ROOT, 'src', 'client', 'guide.tsx'), 'utf8')

function compileGuide(source) {
  const out = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      isolatedModules: true,
    },
  }).outputText
  return out.replace(/import\s*\{[^}]*\}\s*from\s*['"]react['"];?/g, '')
}

const COMPILED = compileGuide(SOURCE)
assert.ok(!/from\s*['"]react['"]/.test(COMPILED), '编译产物须自包含')
const guide = await import('data:text/javascript;base64,' + Buffer.from(COMPILED, 'utf8').toString('base64'))

const LANGS = ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'it', 'ru', 'es', 'pt']

test('GUIDE_LOCALES / GUIDE_COPY：十语齐备且每条词都非空', () => {
  assert.deepEqual([...guide.GUIDE_LOCALES], LANGS)
  assert.deepEqual(Object.keys(guide.GUIDE_COPY).sort(), [...LANGS].sort())
  for (const locale of LANGS) {
    const labels = guide.GUIDE_COPY[locale]
    for (const field of ['title', 'skip', 'next', 'prev', 'done', 'restart']) {
      assert.equal(typeof labels[field], 'string', locale + '.' + field + ' 是字符串')
      assert.ok(labels[field].length > 0, locale + '.' + field + ' 非空')
    }
    assert.match(labels.stepOf(2, 5), /2/)
    assert.match(labels.stepOf(2, 5), /5/)
  }
})

test('normalizeGuideLocale：主语言前缀归一，认不出返回 null', () => {
  assert.equal(guide.normalizeGuideLocale('ru-RU'), 'ru')
  assert.equal(guide.normalizeGuideLocale('ZH_cn'), 'zh')
  assert.equal(guide.normalizeGuideLocale('pt-BR'), 'pt')
  assert.equal(guide.normalizeGuideLocale('EN'), 'en')
  assert.equal(guide.normalizeGuideLocale('xx-YY'), null)
  assert.equal(guide.normalizeGuideLocale(''), null)
})

test('currentGuideLocale：跟 <html lang> 走，认不出或无 document 落 en', () => {
  const run = (lang) => withGlobals({ document: { documentElement: { lang } } }, guide.currentGuideLocale)
  assert.equal(run('ja-JP'), 'ja')
  assert.equal(run('de'), 'de')
  assert.equal(run('xx-YY'), 'en')
  assert.equal(withGlobals({ document: undefined }, guide.currentGuideLocale), 'en')
  assert.equal(guide.guideLang(), 'en')
})

test('guideLabels：按语种取词，未知语种回退 en', () => {
  assert.equal(guide.guideLabels('ja').title, guide.GUIDE_COPY.ja.title)
  assert.equal(guide.guideLabels('pt').skip, guide.GUIDE_COPY.pt.skip)
  assert.equal(guide.guideLabels('xx').title, guide.GUIDE_COPY.en.title)
})

test('guideSteps：本语 → en → zh → 首个可用；undefined / 空表得空数组', () => {
  const zh = [{ title: 'zh', body: 'b' }]
  const en = [{ title: 'en', body: 'b' }]
  const pt = [{ title: 'pt', body: 'b' }]
  const pick = (map, lang) => withGlobals({ document: { documentElement: { lang } } }, () => guide.guideSteps(map))
  assert.deepEqual(pick(undefined, 'ja'), [])
  assert.deepEqual(pick({}, 'ja'), [])
  assert.deepEqual(pick({ zh }, 'ja'), zh, '本语与 en 都缺 → zh')
  assert.deepEqual(pick({ en, zh }, 'ja'), en, 'en 优先于 zh')
  assert.deepEqual(pick({ pt }, 'ja'), pt, '只剩非回退链语种 → 第一个可用')
  assert.deepEqual(pick({ en, zh }, 'en'), en, '本语有词就用本语')
})

test('跳过标记：skipGuide 写 1、读回 true、resetGuide 清掉；存储不可用不抛错', () => {
  const storage = makeStorage()
  const read = () => withGlobals({ localStorage: storage }, () => guide.isGuideSkipped('session-guard'))
  assert.equal(read(), false)
  withGlobals({ localStorage: storage }, () => guide.skipGuide('session-guard'))
  assert.equal(storage.getItem('dsh.guide.session-guard.skipped'), '1')
  assert.equal(read(), true)
  withGlobals({ localStorage: storage }, () => guide.resetGuide('session-guard'))
  assert.equal(read(), false)

  const boom = {
    getItem() {
      throw new Error('denied')
    },
    setItem() {
      throw new Error('denied')
    },
    removeItem() {
      throw new Error('denied')
    },
  }
  assert.equal(withGlobals({ localStorage: boom }, () => guide.isGuideSkipped('ns')), false)
  assert.doesNotThrow(() => withGlobals({ localStorage: boom }, () => guide.skipGuide('ns')))
  assert.doesNotThrow(() => withGlobals({ localStorage: boom }, () => guide.resetGuide('ns')))
})
