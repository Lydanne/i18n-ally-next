import type { ExtensionContext, Uri } from 'vscode'
import type { ExtractHardStringOptions } from '~/commands/extractString'
import type { DetectionResult } from '~/core/types'
import { TreeItemCollapsibleState } from 'vscode'
import { Commands } from '~/commands'
import { BaseTreeItem } from './Base'

export class HardStringDetectResultItem extends BaseTreeItem implements ExtractHardStringOptions {
  collapsibleState = TreeItemCollapsibleState.None

  constructor(
    readonly ctx: ExtensionContext,
    public readonly uri: Uri,
    public readonly detection: DetectionResult,
  ) {
    super(ctx)

    this.contextValue = 'i18n-ally-next-hard-string-item'
    this.label = detection.text.trim()

    this.command = {
      title: 'Go To',
      command: Commands.go_to_range,
      arguments: [
        uri,
        { start: detection.start, end: detection.end },
      ],
    }
  }
}
