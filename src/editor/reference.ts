import type { ExtensionContext, Location, Position, ProviderResult, Range, ReferenceProvider, RenameProvider, TextDocument, WorkspaceEdit } from 'vscode'
import type { ExtensionModule } from '~/modules'
import { languages } from 'vscode'
import { Analyst, CurrentFile, KeyDetector } from '~/core'
import { Global } from '../core/Global'

class Provider implements ReferenceProvider, RenameProvider {
  async provideReferences(document: TextDocument, position: Position): Promise<Location[] | undefined> {
    if (!Global.enabled)
      return []

    const isLocaleFile = CurrentFile.loader.files.some(file => file?.filepath === document.uri.fsPath)
    if (!isLocaleFile && !Global.isLanguageIdSupported(document.languageId))
      return []

    const key = KeyDetector.getKey(document, position)

    if (!key)
      return []

    return await Analyst.getAllOccurrenceLocations(key)
  }

  prepareRename(document: TextDocument, position: Position): ProviderResult<Range | { range: Range, placeholder: string }> {
    if (!Global.enabled || !Global.isLanguageIdSupported(document.languageId))
      return

    const result = KeyDetector.getKeyAndRange(document, position)
    if (!result)
      return
    const { key, range } = result
    return { range, placeholder: key }
  }

  async provideRenameEdits(document: TextDocument, position: Position, newName: string): Promise<WorkspaceEdit | undefined> {
    if (!Global.enabled || !Global.isLanguageIdSupported(document.languageId))
      return

    const key = KeyDetector.getKey(document, position)

    if (!key)
      return

    return await Global.loader.renameKey(key, newName) // TODO:sfc
  }

  constructor(public readonly ctx: ExtensionContext) {}
}

const m: ExtensionModule = (ctx) => {
  const provider = new Provider(ctx)
  return [
    languages.registerReferenceProvider({ scheme: 'file' }, provider),
    languages.registerRenameProvider({ scheme: 'file' }, provider),
  ]
}

export default m
