/* eslint-disable unused-imports/no-unused-vars */
import type { TextDocument } from 'vscode'
import type { DataProcessContext, DirStructure, KeyInDocument, KeyStyle, OptionalFeatures, RewriteKeyContext, RewriteKeySource } from '~/core'
import type { DetectionResult } from '~/core/types'
import type { LanguageId } from '~/utils'
import type { SourceText } from '~/utils/SourceFile'
import { Config } from '~/core'

export type FrameworkDetectionDefine = string[] | { none?: string[], every?: string[], any?: string[] } | ((packages: string[], root: string) => boolean)

export type PackageFileType
  = 'packageJSON'
    | 'pubspecYAML'
    | 'composerJSON'
    | 'gemfile'
    | 'none'

export interface ScopeRange {
  start: number
  end: number
  namespace: string
}

export abstract class Framework {
  abstract id: string
  abstract display: string
  monopoly?: boolean
  enabledParsers?: string[]
  derivedKeyRules?: string[]
  namespaceDelimiter?: string
  supportAutoExtraction?: string[]

  /**
   * Packages names determine whether a frameworks should enable or not
   */
  abstract detection: Partial<Record<PackageFileType, FrameworkDetectionDefine>>

  /**
   * Language Ids to enables annotations
   */
  abstract languageIds: LanguageId[]

  /**
   * Array of regex for detect keys in document
   */
  abstract usageMatchRegex: string | RegExp | (string | RegExp)[] | ((languageId?: string, filepath?: string) => string | RegExp | (string | RegExp)[])

  /**
   * Return possible choices of replacement for messages extracted from code
   */
  abstract refactorTemplates(keypath: string, args?: string[], document?: TextDocument, detection?: DetectionResult): string[]

  /**
   * Analysis the file and get hard strings
   */
  detectHardStrings(document: SourceText): DetectionResult[] | undefined {
    return undefined
  }

  /**
   * Tell the key dector how to add prefix scopes
   */
  getScopeRange(document: SourceText): ScopeRange[] | undefined {
    return undefined
  }

  /**
   * Locale file's name match
   */
  pathMatcher(dirStructure?: DirStructure): string {
    if (dirStructure === 'file')
      return '{locale}.{ext}'
    else if (Config.namespace || this.enableFeatures?.namespace)
      return '{locale}/**/{namespace}.{ext}'
    else
      return '{locale}/**/*.{ext}'
  }

  preferredLocalePaths?: string[]

  preferredKeystyle?: KeyStyle

  preferredDirStructure?: DirStructure

  enableFeatures?: OptionalFeatures

  getUsageMatchRegex(languageId = '*', filepath?: string) {
    let reg: string | RegExp | (string | RegExp)[] | undefined
    if (typeof this.usageMatchRegex === 'function')
      reg = this.usageMatchRegex(languageId, filepath)
    else
      reg = this.usageMatchRegex
    return reg
  }

  getDocumentKeyUsages(_text: string, _languageId?: string): KeyInDocument[] {
    return []
  }

  rewriteKeys(key: string, source: RewriteKeySource, context: RewriteKeyContext = {}) {
    return key
  }

  /**
   * Return alternative aliases for a namespace.
   * Override in frameworks that use namespace name transformations.
   * For example, Transloco converts kebab-case scope names like 'app-not-working'
   * to camelCase aliases like 'appNotWorking' for use as key prefixes in templates.
   */
  getNamespaceAliases(namespace: string): string[] {
    return []
  }

  preprocessData(data: object, context: DataProcessContext): object {
    return data
  }

  deprocessData(data: object, context: DataProcessContext): object {
    return data
  }
}
