import type { CodeLens, Location } from 'vscode'
import { open } from 'fs/promises'
import { commands, Position, Selection, Uri, window, workspace } from 'vscode'
import { Commands, CurrentFile, expect, getExt, Global, KeyDetector, openFile, setupTest, timeout } from '../../ctx'

setupTest('翻譯文字反向引用', () => {
  before(async () => {
    await openFile('src/index.js')
    await getExt().activate()
    for (let attempt = 0; attempt < 50; attempt++) {
      if (Global.loader?.getValueByKey('common:save', 'zh-TW') === '儲存變更')
        break
      await timeout(100)
    }
    CurrentFile.update(window.activeTextEditor!.document.uri)
    expect(CurrentFile.loader.getValueByKey('common:save', 'en')).to.equal('Save changes')
    expect(CurrentFile.loader.getValueByKey('common:save', 'zh-TW')).to.equal('儲存變更')
  })

  it('背景 CodeLens 會統計尚未開啟的程式檔案中的引用', async () => {
    const sourceUri = Uri.joinPath(workspace.workspaceFolders![0].uri, 'src', 'unopened.js')
    const oversizedUri = Uri.joinPath(workspace.workspaceFolders![0].uri, 'src', 'oversized.js')
    await workspace.fs.writeFile(sourceUri, Buffer.from('\uFEFF// Closed source\n// Mixed line endings\r\n/* 😀 */ t(\'common:cancel\')\r\n'))
    const opened: string[] = []
    const listener = workspace.onDidOpenTextDocument(document => opened.push(document.uri.toString()))
    try {
      const oversized = await open(oversizedUri.fsPath, 'w')
      try {
        await oversized.write('t(\'common:cancel\')\n')
        const padding = Buffer.alloc(1024 * 1024, 0x20)
        for (let megabytes = 0; megabytes < 50; megabytes++)
          await oversized.write(padding)
      }
      finally {
        await oversized.close()
      }
      await openFile('locales/en/common.json')
      const localeDocument = window.activeTextEditor!.document
      const lenses = await commands.executeCommand<CodeLens[]>('vscode.executeCodeLensProvider', localeDocument.uri)
      const cancelLens = lenses?.find(lens => lens.command?.arguments?.[0]?.keypath === 'common:cancel')
      expect(cancelLens?.command?.title).to.match(/^\$\(references\) 2\b/)
      expect(opened).not.to.include(sourceUri.toString())
      expect(opened).not.to.include(oversizedUri.toString())
      expect(workspace.textDocuments.some(document => document.uri.toString() === sourceUri.toString())).to.equal(false)

      const references = await commands.executeCommand<Location[]>('vscode.executeReferenceProvider', localeDocument.uri, cancelLens!.range.start)
      const reference = references?.find(reference => reference.uri.toString() === sourceUri.toString())
      expect(reference).not.to.equal(undefined)
      const sourceDocument = await workspace.openTextDocument(sourceUri)
      expect(sourceDocument.getText(reference!.range)).to.equal('common:cancel')
    }
    finally {
      listener.dispose()
      await workspace.fs.delete(oversizedUri)
    }
  })

  for (const file of ['locales/en/common.json', 'locales/zh-TW/common.yaml']) {
    it(`${file} 的 key 可定位至帶有 namespace 的程式引用`, async () => {
      await openFile(file)
      const document = window.activeTextEditor!.document
      const usages = KeyDetector.getUsages(document, CurrentFile.loader)!
      const key = usages.keys.find(key => key.key === 'save')!
      const range = KeyDetector.getRange(document, key, true)
      expect(document.getText(range)).to.equal('save')
      expect(document.getText(KeyDetector.getRange(document, key))).to.equal(file.endsWith('.yaml') ? '儲存變更' : 'Save changes')
      expect(KeyDetector.getKey(document, range.start)).to.equal('common:save')
      const renameTarget = KeyDetector.getKeyAndRange(document, range.start)!
      expect(renameTarget.key).to.equal('common:save')
      expect(document.getText(renameTarget.range)).to.equal('save')

      const references = await commands.executeCommand<Location[]>('vscode.executeReferenceProvider', document.uri, range.start)
      expect(references).to.have.lengthOf(1)
      const reference = references![0]
      const source = await workspace.openTextDocument(reference.uri)
      expect(source.getText(reference.range)).to.equal('common:save')

      const lenses = await commands.executeCommand<CodeLens[]>('vscode.executeCodeLensProvider', document.uri)
      expect(lenses!.some(lens => lens.command?.arguments?.[0]?.keypath === 'common:save')).to.equal(true)
    })
  }

  it('儲存程式碼後會更新引用快取', async () => {
    await openFile('src/index.js')
    const editor = window.activeTextEditor!
    const document = editor.document
    const position = new Position(0, 4)
    const references = () => commands.executeCommand<Location[]>('vscode.executeReferenceProvider', document.uri, position)
    expect(await references()).to.have.lengthOf(1)
    const insertion = document.positionAt(document.getText().length)
    await editor.edit(edit => edit.insert(insertion, 't(\'common:save\')\n'))
    await document.save()

    let updated: Location[] | undefined
    for (let attempt = 0; attempt < 30; attempt++) {
      updated = await references()
      if (updated?.length === 2)
        break
      await timeout(100)
    }
    expect(updated).to.have.lengthOf(2)
  })

  it('引用導覽命令會選取正確的 key', async () => {
    await openFile('src/index.js')
    const document = window.activeTextEditor!.document
    const start = document.getText().indexOf('common:cancel')
    await commands.executeCommand(Commands.go_to_location, {
      filepath: document.uri.fsPath,
      start,
      end: start + 'common:cancel'.length,
    })
    expect(window.activeTextEditor!.document.getText(window.activeTextEditor!.selection)).to.equal('common:cancel')
  })

  it('取消搜尋時會保留原本的檔案與選取範圍', async () => {
    await openFile('src/index.js')
    const editor = window.activeTextEditor!
    const selection = new Selection(1, 3, 1, 16)
    editor.selection = selection
    for (const command of [Commands.search_by_value, Commands.find_in_file_by_value]) {
      await commands.executeCommand(command)
      await commands.executeCommand('workbench.action.closeQuickOpen')
      await timeout(100)
      expect(window.activeTextEditor!.document.uri.toString()).to.equal(editor.document.uri.toString())
      expect(window.activeTextEditor!.selection.isEqual(selection)).to.equal(true)
    }
  })

  it('確認檔案內搜尋結果會導覽至 key', async () => {
    await openFile('src/index.js')
    await commands.executeCommand(Commands.find_in_file_by_value)
    await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem')
    await timeout(100)
    const editor = window.activeTextEditor!
    expect(editor.document.getText(editor.selection)).to.equal('common:save')
  })
})
