import { commands, Uri, window, workspace } from 'vscode'
import { Commands, expect, getExt, Global, openFile, setupTest, timeout } from '../../ctx'

setupTest('Background hard-string scanning', () => {
  it('finds strings without opening the source file until navigation', async () => {
    await commands.executeCommand('workbench.action.closeSidebar')
    await openFile('package.json')
    await getExt().activate()
    for (let attempt = 0; attempt < 50 && !Global.loader; attempt++)
      await timeout(100)
    const framework = Global.getExtractionFrameworksByLang('javascriptreact').find(framework => framework.id === 'react-i18next')!
    expect(framework).not.to.equal(undefined)

    const text = 'Hello from the background scan'
    // VS Code's built-in HTML language contribution also covers .ejs files.
    const target = Uri.joinPath(workspace.workspaceFolders![0].uri, 'hard-string-scan.ejs')
    const source = `<div>${text}</div>\n`
    await workspace.fs.writeFile(target, Buffer.from(source))

    const opened: string[] = []
    const listener = workspace.onDidOpenTextDocument(document => opened.push(document.uri.toString()))
    const detect = framework.detectHardStrings
    const scanned = new Promise<ReturnType<typeof detect>>((resolve) => {
      framework.detectHardStrings = (document) => {
        const detections = detect.call(framework, document)
        if (document.uri.toString() === target.toString())
          resolve(detections)
        return detections
      }
    })

    try {
      await commands.executeCommand('i18n-ally-next-hard-strings.focus')
      const detections = await Promise.race([scanned, timeout(5000).then(() => undefined)])
      const detection = detections?.find(detection => detection.text === text)
      expect(detection, 'the hard-string tree scans the target file').not.to.equal(undefined)
      expect(opened).not.to.include(target.toString())
      expect(workspace.textDocuments.some(document => document.uri.toString() === target.toString())).to.equal(false)

      await commands.executeCommand(Commands.go_to_range, target, { start: detection!.start, end: detection!.end })
      expect(opened).to.include(target.toString())
      const editor = window.activeTextEditor!
      expect(editor.document.uri.toString()).to.equal(target.toString())
      expect(editor.document.getText(editor.selection)).to.equal(text)
    }
    finally {
      framework.detectHardStrings = detect
      listener.dispose()
      if (window.activeTextEditor?.document.uri.toString() === target.toString())
        await commands.executeCommand('workbench.action.closeActiveEditor')
      await workspace.fs.delete(target)
    }
  })
})
