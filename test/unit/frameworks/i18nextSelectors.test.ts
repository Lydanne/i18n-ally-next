import { expect } from 'chai'
import { findI18nextSelectorKeys } from '../../../src/frameworks/i18nextSelectors'

const react = { react: true, namespaceEnabled: true, strict: false }
const reactImport = `import { useTranslation } from 'react-i18next'\n`

describe('i18next selector keys', () => {
  it('applies hook namespaces and explicit per-call overrides', () => {
    const source = `${reactImport}
      const { t } = useTranslation(['a', 'b']);
      t(($) => $.my.nested.key);
      t(($) => $.my.nested.key, { ns: 'b' });
      t(($) => $.b.my.nested.key);
      t(($) => $.b.my.nested.key, { ns: ['a', 'b'] });
      t(($) => $.a.my.nested.key);
      t(($) => $.b.my.nested.key, { ns: 'c' });
    `
    expect(findI18nextSelectorKeys(source, 'typescript', react).map(usage => usage.key)).to.deep.equal([
      'a:my.nested.key',
      'b:my.nested.key',
      'b:my.nested.key',
      'b:my.nested.key',
      'a:a.my.nested.key',
      'c:b.my.nested.key',
    ])
  })

  it('recognizes the primary namespace as a prefix in strict mode', () => {
    const source = `${reactImport}
      const { t } = useTranslation(['a', 'b'] as const);
      const [single] = useTranslation('a');
      t(($) => $.a.my.nested.key);
      single(($) => $.a.my.nested.key);
    `
    const ordinaryKeys = findI18nextSelectorKeys(source, 'typescript', react)
    expect(ordinaryKeys.map(usage => usage.key)).to.deep.equal(['a:a.my.nested.key', 'a:a.my.nested.key'])
    const keys = findI18nextSelectorKeys(source, 'typescript', { ...react, strict: true })
    expect(keys.map(usage => usage.key)).to.deep.equal(['a:my.nested.key', 'a:my.nested.key'])
  })

  it('tracks aliases, lexical scope and static hook key prefixes', () => {
    const source = `
      import { useTranslation as useI18n } from 'react-i18next';
      const { t: translate } = useI18n('outer', { keyPrefix: 'section' });
      translate($ => $.title);
      function nested() {
        const result = useI18n('inner');
        result.t($ => $.title);
      }
      function unrelated(translate) {
        translate($ => $.wrong);
      }
      translate($ => $.title, { keyPrefix: '' });
    `
    expect(findI18nextSelectorKeys(source, 'javascript', react).map(usage => usage.key)).to.deep.equal([
      'outer:section.title',
      'inner:title',
      'outer:title',
    ])
  })

  it('handles i18next imports and static member paths with precise source offsets', () => {
    const call = `translate((msg) => msg['my.key'].steps[0])`
    const path = `msg['my.key'].steps[0]`
    const source = `import i18next, { t as translate } from 'i18next';\nconst emoji = '🌏';\n${call};\ni18next.t(msg => msg.title);`
    const keys = findI18nextSelectorKeys(source, 'typescript', { ...react, react: false, defaultNamespace: 'main' })
    expect(keys.map(usage => usage.key)).to.deep.equal(['main:my.key.steps.0', 'main:title'])
    expect(source.slice(keys[0].start, keys[0].end)).to.equal(path)
    expect(source.slice(keys[0].fullMatchStart, keys[0].fullMatchEnd)).to.equal(call)
    expect(keys[0].syntax).to.equal('i18next-selector')
    expect(keys[0].quoted).to.equal(false)
  })

  it('ignores comments, foreign functions and paths whose keys are dynamic', () => {
    const source = `${reactImport}
      import { t as other } from 'another-library';
      const { t } = useTranslation('a');
      // t($ => $.comment);
      other($ => $.foreign);
      t($ => $.values[name]);
      t($ => target.wrong);
      t($ => $.dynamic, { ns: name });
      t($ => $);
      t($ => $.right);
    `
    expect(findI18nextSelectorKeys(source, 'typescript', react).map(usage => usage.key)).to.deep.equal(['a:right'])
    expect(findI18nextSelectorKeys(source, 'ejs', react)).to.deep.equal([])
  })

  it('detects static selectors written as a function expression', () => {
    const source = `
      import { t as translate } from 'i18next';
      translate(function (messages) { return messages.button.save; });
      translate(function (messages) { const button = messages.button; return button.save; });
    `
    expect(findI18nextSelectorKeys(source, 'javascript', { ...react, react: false }).map(usage => usage.key)).to.deep.equal(['button.save'])
  })
})
