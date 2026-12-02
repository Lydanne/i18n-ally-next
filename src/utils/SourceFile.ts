import type { Uri } from 'vscode'
import { basename, extname } from 'path'
import { slash } from '@antfu/utils'
import micromatch from 'micromatch'
import { workspace } from 'vscode'
import { LanguageIdExtMap } from './LanguageId'

export interface SourceText {
  uri: Uri
  languageId: string
  getText: () => string
}

function getLanguageId(uri: Uri) {
  const filepath = slash(uri.fsPath)
  const filename = basename(filepath)
  const associations = workspace.getConfiguration('files', uri).get<Record<string, string>>('associations') || {}
  let match: [string, string] | undefined
  for (const [pattern, languageId] of Object.entries(associations)) {
    const target = pattern.includes('/') ? filepath : filename
    if ((!match || pattern.length >= match[0].length) && micromatch.isMatch(target, pattern, { dot: true, nocase: true, nonegate: true }))
      match = [pattern, languageId]
  }
  if (match)
    return match[1]

  const extension = extname(filename).slice(1).toLowerCase()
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

  const content = await workspace.decode(await workspace.fs.readFile(uri), { uri })
  const text = normalizeLineEndings(content.replace(/^\uFEFF/, ''))
  return openDocument() ?? { uri, languageId: getLanguageId(uri), getText: () => text }
}
