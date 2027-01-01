import { assert, test } from 'orca/testing'
import { EN, LOCALES, resolveLocale, strings, type Strings } from './i18n'

test('the Language setting wins; Auto follows Orca and falls back to English', () => {
  assert.equal(resolveLocale('en', 'zh-CN'), 'en')
  assert.equal(resolveLocale('zh-CN', 'en-US'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'zh'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'zh-Hans-CN'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'en-US'), 'en')
  assert.equal(resolveLocale('auto', 'fr'), 'en')
  assert.equal(resolveLocale('auto', undefined), 'en')
  assert.equal(resolveLocale('klingon', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLocale(undefined, ''), 'en')
})

test('every language has every entry, of the same kind, and none is left in English by accident', () => {
  const sample = (v: unknown): string => (typeof v === 'function' ? String((v as (...a: unknown[]) => string)(3, 'x', 'y')) : String(v))
  for (const locale of LOCALES) {
    const t = strings(locale) as Record<string, unknown>
    for (const key of Object.keys(EN)) {
      assert.equal(typeof t[key], typeof (EN as Record<string, unknown>)[key], `${locale}.${key}`)
      assert.ok(sample(t[key]).length > 0, `${locale}.${key} is empty`)
    }
    assert.deepEqual(Object.keys(t).sort(), Object.keys(EN).sort())
  }
  const zh = strings('zh-CN') as Record<string, unknown>
  // Names of things stay as they are in every language.
  const same = Object.keys(EN).filter((k) => sample(zh[k]) === sample((EN as Record<string, unknown>)[k]))
  assert.deepEqual(same, [])
})

test('counts and pieces of markup land where each language wants them', () => {
  const zh: Strings = strings('zh-CN')
  assert.equal(EN.tools(1), '1 tool')
  assert.equal(EN.tools(2), '2 tools')
  assert.equal(zh.tools(2), '2 次工具调用')
  assert.equal(EN.wants('api', '<code>Bash</code>'), '<b>api</b> wants <code>Bash</code>')
  assert.equal(zh.wants('api', '<code>Bash</code>'), '<b>api</b> 请求运行 <code>Bash</code>')
  assert.equal(EN.monthDay(10, 16), 'Nov 16')
  assert.equal(zh.monthDay(10, 16), '11月16日')
  assert.equal(EN.ofSetting('200k', null), '200k, the Context window setting')
})

test('Traditional Chinese has no table, so Auto reads as English', () => {
  for (const l of ['zh-Hant', 'zh-TW', 'zh-HK', 'zh-Hant-TW']) assert.equal(resolveLocale('auto', l), 'en')
  for (const l of ['zh-Hans', 'zh-SG', 'zh-Hans-CN']) assert.equal(resolveLocale('auto', l), 'zh-CN')
})
