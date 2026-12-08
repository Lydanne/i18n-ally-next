import type { Location, LocationLink, TextDocument, WorkspaceEdit } from 'vscode'
import { commands, Uri, window, workspace } from 'vscode'
import { CurrentFile, expect, getExt, Global, KeyDetector, setupTest, timeout } from '../../ctx'

const source = `import { useTranslation } from 'react-i18next'

export function SelectorExample() {
  const { t } = useTranslation(['translation', 'pages/home'])
  return <>
    {t(($) => $.description.part2)}
    {t(($) => $.title, { ns: 'pages/home' })}
    {t(($) => $['pages/home'].title)}
    {t(($) => $['pages/home'].title, { ns: ['translation', 'pages/home'] })}
    {t('pages.home:title')}
  </>
}

export function DefaultNamespaceExample() {
  const { t } = useTranslation()
  return <span>{t(($) => $.description.part2)}</span>
}
`

setupTest('React i18next selectors', () => {
  let document: TextDocument
  let sourceUri: Uri
  const descriptionKey = 'translation:description.part2'
  const pageKey = 'pages.home:title'

  before(async () => {
    sourceUri = Uri.joinPath(workspace.workspaceFolders![0].uri, 'src', 'selector-example.tsx')
    await workspace.fs.writeFile(sourceUri, Buffer.from(source))
    document = await workspace.openTextDocument(sourceUri)
    await window.showTextDocument(document)
    await getExt().activate()
    for (let attempt = 0; attempt < 50 && CurrentFile.loader.getValueByKey(pageKey, 'en') !== 'Home'; attempt++)
      await timeout(100)
    expect(CurrentFile.loader.getValueByKey(pageKey, 'en')).to.equal('Home')
  })

  after(async () => {
    if (window.activeTextEditor?.document.uri.toString() === sourceUri.toString())
      await commands.executeCommand('workbench.action.closeActiveEditor')
    await workspace.fs.delete(sourceUri)
  })

  it('detects selectors with hook namespaces and per-call overrides for annotations', () => {
    const usages = KeyDetector.getUsages(document)
    expect(usages?.type).to.equal('code')
    expect(usages?.keys.map(usage => usage.key)).to.deep.equal([
      descriptionKey,
      pageKey,
      pageKey,
      pageKey,
      pageKey,
      descriptionKey,
    ])
  })

  it('finds the locale definition and indexed selector references', async () => {
    const localeUri = Uri.joinPath(workspace.workspaceFolders![0].uri, 'public', 'locales', 'en', 'pages', 'home.json')
    const sourcePosition = document.positionAt(source.indexOf('title, { ns') + 1)
    const definitions = await commands.executeCommand<(Location | LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, sourcePosition)
    const targetUris = definitions?.map(definition => ('targetUri' in definition ? definition.targetUri : definition.uri).toString())
    expect(targetUris).to.include(localeUri.toString())

    const localeDocument = await workspace.openTextDocument(localeUri)
    const position = localeDocument.positionAt(localeDocument.getText().indexOf('"title"') + 2)
    expect(KeyDetector.getKey(localeDocument, position)).to.equal(pageKey)
    const usages = KeyDetector.getUsages(document)?.keys.filter(usage => usage.key === pageKey)
    expect(usages).to.have.lengthOf(4)
    for (const [uri, referencePosition] of [[localeDocument.uri, position], [document.uri, sourcePosition]] as const) {
      const references = await commands.executeCommand<Location[]>('vscode.executeReferenceProvider', uri, referencePosition)
      const fixtureReferences = references?.filter(reference => reference.uri.toString() === sourceUri.toString())
      for (const usage of usages!) {
        const range = KeyDetector.getRange(document, usage)
        expect(fixtureReferences?.some(reference => reference.range.isEqual(range))).to.equal(true)
      }
    }
  })

  it('rejects renaming a selector key from either a selector or a string reference', async () => {
    const renamedKey = 'pages.home:renamedTitle'
    const description = CurrentFile.loader.getValueByKey(descriptionKey, 'en')
    expect(description).to.be.a('string')
    for (const [key, replacement] of [[pageKey, renamedKey], ['description.part2', 'description.renamedPart2']]) {
      const rejection = await Global.loader.renameKey(key, replacement).then(() => undefined, (error: unknown) => error)
      expect(rejection).to.be.instanceOf(Error)
      expect((rejection as Error).message).to.include('i18next selector')
    }

    for (const offset of [source.indexOf('title, { ns') + 1, source.lastIndexOf(pageKey) + 1]) {
      const position = document.positionAt(offset)
      expect(KeyDetector.getKeyAndRange(document, position)?.key).to.equal(pageKey)
      const rename = commands.executeCommand<WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, position, renamedKey)
      const edit = await rename.then(result => result, () => undefined)
      expect(edit?.size ?? 0).to.equal(0)
    }
    expect(CurrentFile.loader.getValueByKey(pageKey, 'en')).to.equal('Home')
    expect(CurrentFile.loader.getValueByKey(descriptionKey, 'en')).to.equal(description)
  })
})
