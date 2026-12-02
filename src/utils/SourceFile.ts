import type { Uri } from 'vscode'
import { basename, extname } from 'path'
import { slash } from '@antfu/utils'
import micromatch from 'micromatch'
import { extensions, FileType, workspace } from 'vscode'
import { LanguageIdExtMap } from './LanguageId'

// Keep whole-file reads bounded, like VS Code's limit for synchronized text models.
const MAX_SOURCE_FILE_SIZE = 50 * 1024 * 1024

export interface SourceText {
  uri: Uri
  languageId: string
  getText: () => string
}

function stringEntries(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function collectLanguageAssociations() {
  const filenames = new Map<string, string>()
  const patterns: [string, string][] = []
  const suffixes = new Map<string, string>()
  for (const extension of extensions.all) {
    const languages: unknown = extension.packageJSON.contributes?.languages
    if (!Array.isArray(languages))
      continue

    for (const language of languages) {
      if (typeof language?.id !== 'string')
        continue

      for (const name of stringEntries(language.filenames))
        filenames.set(name.toLowerCase(), language.id)
      for (const pattern of stringEntries(language.filenamePatterns))
        patterns.push([pattern, language.id])
      for (const suffix of stringEntries(language.extensions))
        suffixes.set(suffix.toLowerCase(), language.id)
    }
  }
  return { filenames, patterns, suffixes }
}

let registeredLanguages: ReturnType<typeof collectLanguageAssociations> | undefined
extensions.onDidChange(() => { registeredLanguages = undefined })

function matchLanguagePattern(associations: [string, string][], filepath: string, filename: string) {
  let match: [string, string] | undefined
  for (const [pattern, languageId] of associations) {
    const target = pattern.includes('/') ? filepath : filename
    if ((!match || pattern.length >= match[0].length) && micromatch.isMatch(target, pattern, { dot: true, nocase: true, nonegate: true }))
      match = [pattern, languageId]
  }
  return match?.[1]
}

function getLanguageId(uri: Uri) {
  const filepath = slash(uri.fsPath)
  const filename = basename(filepath).toLowerCase()
  const associations = workspace.getConfiguration('files', uri).get<Record<string, string>>('associations') || {}
  const configured = matchLanguagePattern(Object.entries(associations), filepath, filename)
  if (configured)
    return configured

  const { filenames, patterns, suffixes } = registeredLanguages ??= collectLanguageAssociations()
  const byName = filenames.get(filename) || matchLanguagePattern(patterns, filepath, filename)
  if (byName)
    return byName

  for (let dot = filename.indexOf('.'); dot >= 0; dot = filename.indexOf('.', dot + 1)) {
    const bySuffix = suffixes.get(filename.slice(dot))
    if (bySuffix)
      return bySuffix
  }

  const extension = extname(filename).slice(1)
  return Object.entries(LanguageIdExtMap).find(([, value]) => value === extension)?.[0] ?? extension
}

function normalizeLineEndings(text: string) {
  const lineBreaks = /\r\n?|\n/g
  let carriageReturns = 0
  let lineFeeds = 0
  let hasBareCarriageReturn = false
  for (const [ending] of text.matchAll(lineBreaks)) {
    if (ending === '\n')
      lineFeeds++
    else
      carriageReturns++
    hasBareCarriageReturn ||= ending === '\r'
  }

  // Match the editor's line endings so offsets still work when navigating to a result.
  return hasBareCarriageReturn || (carriageReturns && lineFeeds)
    ? text.replace(lineBreaks, carriageReturns > lineFeeds ? '\r\n' : '\n')
    : text
}

export async function readSourceFile(uri: Uri): Promise<SourceText> {
  const resource = uri.toString()
  const openDocument = () => workspace.textDocuments.find(document => document.uri.toString() === resource)
  const document = openDocument()
  if (document)
    return document

  const stat = await workspace.fs.stat(uri)
  if (!(stat.type & FileType.File))
    throw new Error('Not a regular file')
  if (stat.size > MAX_SOURCE_FILE_SIZE)
    throw new Error('File is larger than 50 MiB')

  const bytes = await workspace.fs.readFile(uri)
  if (bytes.byteLength > MAX_SOURCE_FILE_SIZE)
    throw new Error('File is larger than 50 MiB')
  const content = await workspace.decode(bytes, { uri })
  const text = normalizeLineEndings(content.replace(/^\uFEFF/, ''))
  return openDocument() ?? { uri, languageId: getLanguageId(uri), getText: () => text }
}
