import type { TextDocument } from 'vscode'
import type { LanguageId } from '../utils'
import type { DetectionResult } from '~/core'
import type { SourceText } from '~/utils/SourceFile'
import { Config } from '~/core'
import { DefaultDynamicExtractionsRules, DefaultExtractionRules, ExtractionRule, ExtractionScore, extractionsParsers } from '~/extraction'
import { Framework } from './base'

class FluentVueFramework extends Framework {
  id = 'fluent-vue'
  display = 'fluent-vue'

  detection = {
    packageJSON: [
      'fluent-vue',
    ],
  }

  languageIds: LanguageId[] = [
    'vue',
    'vue-html',
    'javascript',
    'typescript',
    'ejs',
  ]

  enabledParsers = ['ftl']

  // for visualize the regex, you can use https://regexper.com/
  usageMatchRegex = [
    // Directive
    'v-t:({key})[\\s\\n=]',
    // Component
    'i18n[ (\\n]\\s*path=[\'"`]({key})[\'"`]',
    // Instance methods
    '(?:(?:this\\.|[^\\w\\d])(?:\\$t|\\$ta)\\()\\s*[\'"`]({key})[\'"`]',
    // fluent methods
    '(?:fluent\\.(?:format|formatAttrs)\\()\\s*[\'"`]({key})[\'"`]',
  ]

  refactorTemplates(keypath: string, args?: string[], document?: TextDocument, detection?: DetectionResult): string[] {
    let params = `'${keypath}'`
    if (args?.length)
      params += `, [${args.join(', ')}]`

    switch (detection?.source) {
      case 'html-inline':
        return [`{{ $t(${params}) }}`]
      case 'html-attribute':
        return [`$t(${params})`]
      case 'js-string':
        return [`$t(${params})`, `this.$t(${params})`]
    }

    return [
      `{{ $t(${params}) }}`,
      `this.$t(${params})`,
      `$t(${params})`,
      keypath,
    ]
  }

  supportAutoExtraction = ['vue']

  detectHardStrings(doc: SourceText) {
    const text = doc.getText()

    return extractionsParsers.html.detect(
      text,
      [new FluentVueExtractionRule(), ...DefaultExtractionRules],
      DefaultDynamicExtractionsRules,
      Config.extractParserHTMLOptions,
      // <script>
      script => extractionsParsers.babel.detect(
        script,
        DefaultExtractionRules,
        DefaultDynamicExtractionsRules,
        Config.extractParserBabelOptions,
      ),
    )
  }
}

export class FluentVueExtractionRule extends ExtractionRule {
  name = 'fluent-vue'

  shouldExtract(str: string) {
    // Looks like ftl format: "key = value"
    if (str.match(/[\w-]+\s?=.+/g))
      return ExtractionScore.MustExclude
    return ExtractionScore.ShouldInclude
  }
}

export default FluentVueFramework
