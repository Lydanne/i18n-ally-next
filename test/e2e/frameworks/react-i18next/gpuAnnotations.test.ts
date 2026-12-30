import type { InlayHint } from 'vscode'
import { commands, ConfigurationTarget, Selection, Uri, ViewColumn, window, workspace } from 'vscode'
import { expect, getExt, openFile, setupTest, timeout } from '../../ctx'

setupTest('GPU annotations', () => {
  it('switches GPU translations between replacement, editing and suffix modes', async () => {
    await openFile('src/App.jsx')
    await getExt().activate()
    const editor = window.activeTextEditor!
    const { document, selection } = editor
    const key = '\'translation:title\''
    const offset = document.getText().indexOf(key)
    expect(offset).to.be.greaterThan(-1)
    const position = document.positionAt(offset + key.length)
    const range = document.lineAt(position).range
    const beginning = new Selection(0, 0, 0, 0)
    const onKey = new Selection(position, position)
    const config = workspace.getConfiguration()
    const setting = 'editor.experimentalGpuAcceleration'
    const previous = config.inspect(setting)?.workspaceValue
    const annotations = 'i18n-ally-next.annotations'
    const previousAnnotations = config.inspect(annotations)?.workspaceValue
    const inplace = 'i18n-ally-next.annotationInPlace'
    const full = 'i18n-ally-next.annotationInPlaceFullMatch'
    const enabled = 'editor.inlayHints.enabled'
    const restore = [inplace, full, enabled].map(key => [key, config.inspect<string | boolean>(key)?.workspaceValue] as const)

    async function check(expected: string[], end = position) {
      const hints = await commands.executeCommand<InlayHint[]>('vscode.executeInlayHintProvider', document.uri, range)
      expect(hints.filter(h => h.position.isEqual(end)).map(h => h.label)).to.deep.equal(expected)
    }

    try {
      editor.selection = beginning
      await config.update(inplace, true, ConfigurationTarget.Workspace)
      await config.update(enabled, 'on', ConfigurationTarget.Workspace)
      await timeout(1000)
      for (const mode of ['on', 'editorView']) {
        await config.update(setting, mode, ConfigurationTarget.Workspace)
        await check(['hello'])
        await config.update(setting, 'off', ConfigurationTarget.Workspace)
        await check([])
      }
      await config.update(setting, 'on', ConfigurationTarget.Workspace)
      editor.selections = [beginning, onKey]
      await timeout(1000)
      await check([])
      editor.selection = onKey
      await timeout(1000)
      await check([])

      const split = await window.showTextDocument(document, ViewColumn.Beside)
      try {
        expect(split).not.to.equal(editor)
        split.selection = beginning
        await timeout(1000)
        await check([])
      }
      finally {
        await commands.executeCommand('workbench.action.closeActiveEditor')
        await window.showTextDocument(document, ViewColumn.One)
      }
      editor.selection = beginning
      await timeout(1000)
      await check(['hello'])
      await config.update(full, true, ConfigurationTarget.Workspace)
      await check(['hello'], position.translate(0, 1))
      await config.update(full, false, ConfigurationTarget.Workspace)
      await config.update(inplace, false, ConfigurationTarget.Workspace)
      await check(['·hello'])
      await config.update(inplace, true, ConfigurationTarget.Workspace)
      await config.update(enabled, 'offUnlessPressed', ConfigurationTarget.Workspace)
      await check(['·hello'])
      await config.update(enabled, 'off', ConfigurationTarget.Workspace)
      await check([])
      await config.update(enabled, 'on', ConfigurationTarget.Workspace)
      await config.update(annotations, false, ConfigurationTarget.Workspace)
      await check([])
      await config.update(annotations, true, ConfigurationTarget.Workspace)
      await check(['hello'])
      const other = await workspace.openTextDocument(Uri.joinPath(workspace.workspaceFolders![0].uri, 'package.json'))
      await window.showTextDocument(other, ViewColumn.Beside)
      await check(['hello'])
      await config.update(setting, 'off', ConfigurationTarget.Workspace)
      await check([])
    }
    finally {
      await window.showTextDocument(document, ViewColumn.One)
      editor.selection = selection
      for (const [key, value] of restore)
        await config.update(key, value, ConfigurationTarget.Workspace)
      await config.update(annotations, previousAnnotations, ConfigurationTarget.Workspace)
      await config.update(setting, previous, ConfigurationTarget.Workspace)
    }
  })
})
