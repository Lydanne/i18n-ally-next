import type { InlayHint } from 'vscode'
import { commands, ConfigurationTarget, Uri, ViewColumn, window, workspace } from 'vscode'
import { expect, getExt, openFile, setupTest, timeout } from '../../ctx'

setupTest('GPU annotations', () => {
  it('shows one translation after the quoted key only in GPU modes', async () => {
    await openFile('src/App.jsx')
    await getExt().activate()
    const { document } = window.activeTextEditor!
    const key = '\'translation:title\''
    const offset = document.getText().indexOf(key)
    expect(offset).to.be.greaterThan(-1)
    const position = document.positionAt(offset + key.length)
    const range = document.lineAt(position).range
    const config = workspace.getConfiguration()
    const setting = 'editor.experimentalGpuAcceleration'
    const previous = config.inspect(setting)?.workspaceValue
    const annotations = 'i18n-ally-next.annotations'
    const previousAnnotations = config.inspect(annotations)?.workspaceValue

    async function check(expected: string[]) {
      const hints = await commands.executeCommand<InlayHint[]>('vscode.executeInlayHintProvider', document.uri, range)
      expect(hints.filter(h => h.position.isEqual(position)).map(h => h.label)).to.deep.equal(expected)
    }

    try {
      await timeout(1000)
      for (const mode of ['on', 'editorView']) {
        await config.update(setting, mode, ConfigurationTarget.Workspace)
        await check(['·hello'])
        await config.update(setting, 'off', ConfigurationTarget.Workspace)
        await check([])
      }
      await config.update(setting, 'on', ConfigurationTarget.Workspace)
      await config.update(annotations, false, ConfigurationTarget.Workspace)
      await check([])
      await config.update(annotations, true, ConfigurationTarget.Workspace)
      await check(['·hello'])
      const other = await workspace.openTextDocument(Uri.joinPath(workspace.workspaceFolders![0].uri, 'package.json'))
      await window.showTextDocument(other, ViewColumn.Beside)
      await check(['·hello'])
      await config.update(setting, 'off', ConfigurationTarget.Workspace)
      await check([])
    }
    finally {
      await window.showTextDocument(document, ViewColumn.One)
      await config.update(annotations, previousAnnotations, ConfigurationTarget.Workspace)
      await config.update(setting, previous, ConfigurationTarget.Workspace)
    }
  })
})
