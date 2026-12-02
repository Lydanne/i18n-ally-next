import type { FileSystemWatcher } from 'vscode'
import type { ScopeRange } from './base'
import type { RewriteKeyContext, RewriteKeySource } from '~/core'
import type { LanguageId } from '~/utils'
import type { SourceText } from '~/utils/SourceFile'
import fs from 'fs'
import path from 'path'
import YAML from 'js-yaml'
import { workspace } from 'vscode'
import { Global } from '~/core'
import { File, Log } from '~/utils'
import { Framework } from './base'

const CustomFrameworkConfigFilenames = [
  './.vscode/i18n-ally-next-custom-framework.yml',
  './.vscode/i18n-ally-custom-framework.yml',
]

interface CustomFrameworkConfig {
  languageIds?: LanguageId[] | LanguageId
  usageMatchRegex?: string[] | string
  scopeRangeRegex?: string
  refactorTemplates?: string[]
  monopoly?: boolean
  namespace?: boolean
  namespaceDelimiter?: string

  keyMatchReg?: string[] | string // deprecated. use "usageMatchRegex" instead
}

class CustomFramework extends Framework {
  id = 'custom'
  display = 'Custom'

  private watchingFor: string | undefined
  private activeConfigFilename: string | undefined
  private watcher: FileSystemWatcher | undefined
  private data: CustomFrameworkConfig | undefined

  detection = {
    none: (_: string[], root: string) => {
      return this.load(root)
    },
  }

  load(root: string) {
    const filename = this.findConfigFile(root)
    this.startWatch(root)
    if (!filename) {
      this.data = undefined
      return false
    }
    try {
      const raw = File.readSync(filename)
      this.data = YAML.load(raw) as any
      Log.info(`🍱 Custom framework setting loaded from ${filename}. \n${JSON.stringify(this.data, null, 2)}\n`)
      return true
    }
    catch (e) {
      Log.error(e)
      this.data = undefined
      return false
    }
  }

  private findConfigFile(root: string): string | undefined {
    for (const configFilename of CustomFrameworkConfigFilenames) {
      const filename = path.resolve(root, configFilename)
      if (fs.existsSync(filename)) {
        this.activeConfigFilename = configFilename
        return filename
      }
    }
    this.activeConfigFilename = undefined
    return undefined
  }

  get languageIds(): LanguageId[] {
    let id = this.data?.languageIds || []
    if (typeof id === 'string')
      id = [id]

    return id
  }

  get usageMatchRegex(): string[] {
    let id = this.data?.usageMatchRegex ?? this.data?.keyMatchReg ?? []
    if (typeof id === 'string')
      id = [id]

    return id
  }

  // @ts-expect-error
  get monopoly() {
    return this.data?.monopoly || false
  }

  set monopoly(_) {}

  // @ts-expect-error
  get enableFeatures() {
    if (this.data?.namespace)
      return { namespace: true }
    return undefined
  }

  set enableFeatures(_) {}

  // @ts-expect-error
  get namespaceDelimiter() {
    return this.data?.namespaceDelimiter
  }

  set namespaceDelimiter(_) {}

  refactorTemplates(keypath: string) {
    return (this.data?.refactorTemplates || ['$1'])
      .map(i => i.replace(/\$1/g, keypath))
  }

  rewriteKeys(key: string, source: RewriteKeySource, context: RewriteKeyContext = {}) {
    const delimiter = this.namespaceDelimiter
    if (!delimiter || delimiter === '.')
      return key
    // 仅当 key 原本就包含显式 namespace 且与 scope namespace 冲突时，去掉重复的 namespace 前缀
    if (
      context.hasExplicitNamespace
      && context.namespace
      && key.startsWith(context.namespace + delimiter)
    ) {
      key = key.slice(context.namespace.length + delimiter.length)
    }
    return key
  }

  getScopeRange(document: SourceText): ScopeRange[] | undefined {
    if (!this.data?.scopeRangeRegex)
      return undefined

    if (!this.languageIds.includes(document.languageId as any))
      return

    const ranges: ScopeRange[] = []
    const text = document.getText()
    const reg = new RegExp(this.data.scopeRangeRegex, 'g')

    for (const match of text.matchAll(reg)) {
      if (match?.index == null)
        continue

      // end previous scope
      if (ranges.length)
        ranges[ranges.length - 1].end = match.index

      // start new scope if namespace provides
      if (match[1]) {
        ranges.push({
          start: match.index,
          end: text.length,
          namespace: match[1] as string,
        })
      }
    }

    return ranges
  }

  startWatch(root?: string) {
    if (this.watchingFor) {
      this.watchingFor = undefined
      if (this.watcher)
        this.watcher.dispose()
    }
    this.watchingFor = root
    if (root && this.activeConfigFilename) {
      const filename = path.resolve(root, this.activeConfigFilename)
      this.watcher = workspace.createFileSystemWatcher(filename)
      const reload = () => {
        Log.info('\n🍱 Custom framework setting changed. Reloading...')
        this.watchingFor = undefined
        if (this.watcher) {
          this.watcher.dispose()
          Global.update()
        }
      }
      this.watcher.onDidChange(reload)
      this.watcher.onDidCreate(reload)
      this.watcher.onDidDelete(reload)
    }
  }
}

export default CustomFramework
