import type { DetectionResult } from '~/core'
import type { ExtensionModule } from '~/modules'
import type { SourceText } from '~/utils/SourceFile'
import { relative } from 'path'
import { commands, window } from 'vscode'
import { Commands } from '~/commands'
import { Config, Global } from '~/core'
import { trimDetection } from '~/extraction'
import i18n from '~/i18n'

export async function DetectHardStrings(document = window.activeTextEditor?.document, warn = true) {
  if (!document)
    return

  return detectHardStringsInSource(document, warn)?.map(detection => ({ ...detection, document }))
}

export function detectHardStringsInSource(source: SourceText, warn: boolean): DetectionResult[] | undefined {
  const frameworks = Global.getExtractionFrameworksByLang(source.languageId)

  if (!frameworks.length) {
    if (warn)
      window.showWarningMessage(i18n.t('refactor.extracting_not_support_for_lang', source.languageId))
    return
  }

  const ignored = Config.extractIgnored
  const ignoredByFiles = Config.extractIgnoredByFiles[relative(Config.root, source.uri.fsPath)] || []
  return frameworks.flatMap(framework => (framework.detectHardStrings(source) || [])
    .filter(Boolean)
    .map(trimDetection)
    .filter((detection): detection is DetectionResult => detection !== undefined && !ignored.includes(detection.text) && !ignoredByFiles.includes(detection.text)))
}

export default <ExtensionModule> function m() {
  return [
    commands.registerCommand(Commands.detect_hard_strings, DetectHardStrings),
  ]
}
