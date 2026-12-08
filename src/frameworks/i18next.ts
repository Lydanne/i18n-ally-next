import type { RewriteKeyContext, RewriteKeySource } from '~/core'
import type { LanguageId } from '~/utils'
import { Config, Global } from '~/core'
import { Framework } from './base'
import { findI18nextSelectorKeys } from './i18nextSelectors'

export function getI18nextSelectorUsages(text: string, languageId: string | undefined, react: boolean) {
  const namespaceEnabled = Global.namespaceEnabled
  const defaultTranslation = Global.loader?.root.getChild('translation')?.meta?.namespace === 'translation'
  return findI18nextSelectorKeys(text, languageId, {
    react,
    defaultNamespace: Config.defaultNamespace || (defaultTranslation ? 'translation' : undefined),
    namespaceEnabled,
    strict: Config.i18nextStrictSelectors,
  })
}

class I18nextFramework extends Framework {
  id = 'i18next'
  display = 'i18next'
  namespaceDelimiter = ':'

  // both `/` and `:` should work as delimiter, #425
  namespaceDelimiters = [':', '/']
  namespaceDelimitersRegex = /[:/]/g

  detection = {
    packageJSON: {
      any: [
        'i18next',
      ],
      none: [
        'react-i18next',
      ],
    },
  }

  languageIds: LanguageId[] = [
    'javascript',
    'typescript',
    'javascriptreact',
    'typescriptreact',
    'ejs',
  ]

  // for visualize the regex, you can use https://regexper.com/
  usageMatchRegex = [
    '(?:i18next|i18n|req)\\.t\\(\\s*[\'"`]({key})[\'"`]',
  ]

  getDocumentKeyUsages(text: string, languageId?: string) {
    return getI18nextSelectorUsages(text, languageId, false)
  }

  enableFeatures = {
    namespace: true,
  }

  derivedKeyRules = [
    '{key}_plural',
    '{key}_0',
    '{key}_1',
    '{key}_2',
    '{key}_3',
    '{key}_4',
    '{key}_5',
    '{key}_6',
    '{key}_7',
    '{key}_8',
    '{key}_9',
    // support v4 format as well as v3
    '{key}_zero',
    '{key}_one',
    '{key}_two',
    '{key}_few',
    '{key}_many',
    '{key}_other',
  ]

  refactorTemplates(keypath: string) {
    return [
      keypath,
    ]
  }

  rewriteKeys(key: string, source: RewriteKeySource, context: RewriteKeyContext = {}) {
    const delimiter = this.namespaceDelimiter
    // In i18next, `:` separates namespace from key, while `/` is a path separator
    // within the namespace itself (e.g. `pages/home:title` → ns=`pages/home`, key=`title`).
    // The tree stores namespace with `/` replaced by `.` (via getFileInfo), so we need to
    // convert `/` in the namespace part to `.` while keeping `:` as the ns-key delimiter.
    const colonIndex = key.indexOf(':')
    const slashIndex = key.indexOf('/')
    let normalizedKey: string
    if (colonIndex >= 0) {
      const rawNsPart = key.slice(0, colonIndex)
      const nsPart = rawNsPart.replace(/\//g, '.')
      const keyPart = key.slice(colonIndex + 1)
      const isKeyPrefixStyle = !context.hasExplicitNamespace
        && !rawNsPart.includes('/')
        && nsPart.includes('.')
      if (isKeyPrefixStyle) {
        const dotIndex = nsPart.indexOf('.')
        const realNs = nsPart.slice(0, dotIndex)
        const keyPrefix = nsPart.slice(dotIndex + 1)
        normalizedKey = `${realNs}${delimiter}${keyPrefix}.${keyPart}`
      }
      else {
        normalizedKey = `${nsPart}${delimiter}${keyPart}`
      }
    }
    else if (slashIndex >= 0) {
      const lastSlash = key.lastIndexOf('/')
      const nsPart = key.slice(0, lastSlash).replace(/\//g, '.')
      const keyPart = key.slice(lastSlash + 1)
      normalizedKey = nsPart + delimiter + keyPart
    }
    else {
      normalizedKey = key
    }
    // when explicitly set the namespace, ignore current namespace scope
    if (
      context.hasExplicitNamespace
      && context.namespace
      && normalizedKey.startsWith(context.namespace + delimiter)
    ) {
      // If the explicit namespace in the key matches the scope namespace, we don't need to strip it.
      // Because `i18next` tree structures the keys with the namespace as the first part.
      // E.g. `errors:network.unauthorized` should be looked up as `errors` namespace and `network.unauthorized` key.
      // The tree keys are formatted with namespaceDelimiter, e.g. `errors:network.unauthorized`.
      // So we just return the normalizedKey.
    }
    return normalizedKey
  }
}

export default I18nextFramework
