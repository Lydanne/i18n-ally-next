import type { TextDocument } from 'vscode'
import type { ExtensionModule } from '~/modules'
import { commands, Range, Selection, TextEditorRevealType, Uri, window, workspace } from 'vscode'
import { Commands } from '~/extension'

export async function GoToRange(target: TextDocument | Uri, range: Range | { start: number, end: number }) {
  if (!target || !range)
    return

  const document = target instanceof Uri ? await workspace.openTextDocument(target) : target
  const selectionRange = range instanceof Range
    ? range
    : new Range(document.positionAt(range.start), document.positionAt(range.end))
  const editor = await window.showTextDocument(document)
  editor.selection = new Selection(selectionRange.end, selectionRange.start)
  editor.revealRange(editor.selection, TextEditorRevealType.InCenter)
}

export default <ExtensionModule> function () {
  return [
    commands.registerCommand(Commands.go_to_range, GoToRange),
  ]
}
