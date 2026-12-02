import type { ExtensionContext, TextDocument } from 'vscode'
import type { Loader } from './loaders/Loader'
import type { RewriteKeyContext } from './types'
import type { KeyInDocument } from '~/core'
import type { ScopeRange } from '~/frameworks'
import type { SourceText } from '~/utils/SourceFile'
import { Position, Range, workspace } from 'vscode'
import { CurrentFile } from '~/core'
import { joinNamespaceKey } from '~/core/keypath'
import { regexFindKeys } from '~/utils'
import { Config } from './Config'
import { Global } from './Global'

export interface KeyUsages {
  type: 'code' | 'locale'
  keys: KeyInDocument[]
  locale: string
  namespace?: string
}

export class KeyDetector {
  static getKeyByContent(text: string) {
    const keys = new Set<string>()
    const regs = Global.getUsageMatchRegex()

    for (const reg of regs) {
      (text.match(reg) || [])
        .forEach(key =>
          keys.add(key.replace(reg, '$1')),
        )
    }

    return Array.from(keys)
  }

  static getKeyRange(document: TextDocument, position: Position, dotEnding?: boolean) {
    if (Config.disablePathParsing)
      dotEnding = true

    const isLocaleFile = CurrentFile.loader.files.some(f => f?.filepath === document.uri.fsPath)
    if (isLocaleFile) {
      const usages = KeyDetector.getUsages(document, CurrentFile.loader)
      const offset = document.offsetAt(position)
      const found = usages?.keys.find(k => KeyDetector.hasOffset(k, offset, true))
      if (found) {
        const key = KeyDetector.getKeypath(found.key, usages?.namespace)
        const range = KeyDetector.getRange(document, found, true)
        if (!dotEnding)
          return { range, key }

        const delimiter = Global.getNamespaceDelimiter()
        if (!key || key.endsWith('.') || (delimiter && key.endsWith(delimiter)))
          return { range, key }
      }
    }

    if (!isLocaleFile && !Config._regexUsageMatch) {
      const offset = document.offsetAt(position)
      const usage = Global.enabledFrameworks.flatMap(f => f.getDocumentKeyUsages(document.getText(), document.languageId))
        .find(item => item.start <= offset && offset <= item.end)
      if (usage) {
        const range = new Range(document.positionAt(usage.start), document.positionAt(usage.end))
        if (!dotEnding || usage.key.endsWith('.'))
          return { range, key: usage.key, exactRange: true }
      }
    }
    const regs = Global.getUsageMatchRegex(document.languageId, document.uri.fsPath)
    for (const regex of regs) {
      const range = document.getWordRangeAtPosition(position, regex)
      if (range) {
        const key = document.getText(range).replace(regex, '$1')

        if (dotEnding) {
          const delimiter = Global.getNamespaceDelimiter()
          if (!key || key.endsWith('.') || (delimiter && key.endsWith(delimiter)))
            return { range, key }
        }
        else {
          return { range, key }
        }
      }
    }
  }

  static getKey(document: TextDocument, position: Position, dotEnding?: boolean) {
    const keyRange = KeyDetector.getKeyRange(document, position, dotEnding)
    return keyRange?.key
  }

  static getScopedKey(document: TextDocument, position: Position) {
    const scopes = Global.enabledFrameworks.flatMap(f => f.getScopeRange(document) || [])
    if (scopes.length > 0) {
      const offset = document.offsetAt(position)
      return scopes.filter(s => s.start < offset && offset < s.end).map(s => s.namespace).join('.')
    }
  }

  static getKeypath(key: string, namespace?: string) {
    return joinNamespaceKey(key, namespace, Global.getNamespaceDelimiter())
  }

  static getOffsets(key: KeyInDocument, useKeyRange = false) {
    if (useKeyRange && key.keyStart != null && key.keyEnd != null)
      return { start: key.keyStart, end: key.keyEnd }
    return { start: key.start, end: key.end }
  }

  static getRange(document: TextDocument, key: KeyInDocument, useKeyRange = false) {
    const { start, end } = KeyDetector.getOffsets(key, useKeyRange)
    return new Range(document.positionAt(start), document.positionAt(end))
  }

  static hasOffset(key: KeyInDocument, offset: number, useKeyRange = false) {
    const { start, end } = KeyDetector.getOffsets(key, useKeyRange)
    return start <= offset && offset <= end
  }

  static getKeyAndRange(document: TextDocument, position: Position, dotEnding?: boolean) {
    const result = KeyDetector.getKeyRange(document, position, dotEnding)
    const { range, key } = result || {}
    if (!range || !key)
      return

    if ((result && 'exactRange' in result) || CurrentFile.loader.files.some(file => file?.filepath === document.uri.fsPath))
      return { range, key }

    const matchText = document.getText(range)
    const relativeStart = matchText.lastIndexOf(key)
    if (relativeStart >= 0) {
      const start = document.offsetAt(range.start) + relativeStart
      return { range: new Range(document.positionAt(start), document.positionAt(start + key.length)), key }
    }

    const end = range.end.character - 1
    const start = end - key.length
    const keyRange = new Range(
      new Position(range.end.line, start),
      new Position(range.end.line, end),
    )
    return {
      range: keyRange,
      key,
    }
  }

  static init(ctx: ExtensionContext) {
    workspace.onDidChangeTextDocument(
      (e) => {
        delete this._get_keys_cache[e.document.uri.fsPath]
        delete this._get_locale_keys_cache[e.document.uri.fsPath]
      },
      null,
      ctx.subscriptions,
    )
    CurrentFile.loader.onDidChange(
      (source) => {
        if (!source)
          return
        this._get_keys_cache = {}
        this._get_locale_keys_cache = {}
      },
      null,
      ctx.subscriptions,
    )
  }

  private static _get_keys_cache: Record<string, KeyInDocument[]> = {}
  private static _get_locale_keys_cache: Record<string, KeyInDocument[]> = {}

  static getKeys(document: TextDocument | string, regs?: RegExp[], dotEnding?: boolean, scopes?: ScopeRange[]): KeyInDocument[] {
    if (typeof document === 'string')
      return regexFindKeys(document, Global.getUsageMatchRegex(), dotEnding, undefined, scopes)

    const filepath = document.uri.fsPath
    return this._get_keys_cache[filepath] ??= this.getKeysInSource(document, regs, dotEnding, scopes)
  }

  static getKeysInSource(source: SourceText, regs?: RegExp[], dotEnding?: boolean, scopes?: ScopeRange[]): KeyInDocument[] {
    const { languageId, uri } = source
    const text = source.getText()
    const filepath = uri.fsPath
    const rewriteContext: RewriteKeyContext = { targetFile: filepath }
    regs ??= Global.getUsageMatchRegex(languageId, filepath)
    scopes ??= Global.enabledFrameworks.flatMap(f => f.getScopeRange(source) || [])
    const keys = regexFindKeys(text, regs, dotEnding, rewriteContext, scopes)
    if (!Config._regexUsageMatch) {
      for (const usage of Global.enabledFrameworks.flatMap(f => f.getDocumentKeyUsages(text, languageId))) {
        if (!keys.some(key => key.start === usage.start))
          keys.push(usage)
      }
      keys.sort((a, b) => a.start - b.start)
    }
    return keys
  }

  static getUsages(document: TextDocument, loader?: Loader): KeyUsages | undefined {
    if (loader == null)
      loader = CurrentFile.loader

    let keys: KeyInDocument[] = []
    let locale = Config.displayLanguage
    let namespace: string | undefined
    let type: 'locale' | 'code' = 'code'
    const filepath = document.uri.fsPath

    // locale file
    const localeFile = loader.files.find(f => f?.filepath === filepath)
    if (localeFile) {
      type = 'locale'
      const parser = Global.enabledParsers.find(p => p.annotationLanguageIds.includes(document.languageId))
      if (!parser)
        return

      if (Global.namespaceEnabled)
        namespace = loader.getNamespaceFromFilepath(filepath)

      locale = localeFile.locale
      const parsedKeys = this._get_locale_keys_cache[filepath]
        || (this._get_locale_keys_cache[filepath] = parser.annotationGetKeys(document))
      keys = parsedKeys
        .filter(({ key }) => loader!.getTreeNodeByKey(KeyDetector.getKeypath(key, namespace))?.type === 'node')
    }
    // code
    else if (Global.isLanguageIdSupported(document.languageId)) {
      keys = KeyDetector.getKeys(document)
    }
    else {
      return
    }

    return {
      type,
      keys,
      locale,
      namespace,
    }
  }
}
