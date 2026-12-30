import type { DecorationOptions, Disposable, TextDocument, TextEditor, TextEditorDecorationType } from 'vscode'
import type { KeyUsages, Loader } from '~/core'
import type { ExtensionModule } from '~/modules'
import throttle from 'lodash/throttle'
import { EventEmitter, Hover, InlayHint, languages, Range, window, workspace } from 'vscode'
import { searchDecorations } from '~/commands/searchDecorations'
import { Config, CurrentFile, Global, KeyDetector } from '~/core'
import { THROTTLE_DELAY } from '../meta'
import { getCommentState } from '../utils/shared'
import { createHover } from './hover'

const underlineDecorationType = window.createTextEditorDecorationType({
  textDecoration: 'underline',
})

const disappearDecorationType = window.createTextEditorDecorationType({
  textDecoration: 'none; display: none;', // a hack to inject custom style
})

export type DecorationOptionsWithGutter = DecorationOptions & { gutterType: string }

// The GPU renderer only draws decoration content at the end of a line.
function useInlayHints(document: TextDocument) {
  const gpu = workspace.getConfiguration('editor', document).get<string>('experimentalGpuAcceleration')
  return gpu === 'on' || gpu === 'editorView'
}

const annotation: ExtensionModule = (ctx) => {
  // Keep each split editor's document independent of the active file's loader.
  const hints = new WeakMap<TextDocument, { version: number, items: InlayHint[] }>()
  const hintsChanged = new EventEmitter<void>()

  function setHints(document: TextDocument, items: InlayHint[]) {
    if (items.length)
      hints.set(document, { version: document.version, items })
    else if (!hints.delete(document))
      return
    hintsChanged.fire()
  }

  const gutterTypes: Record<string, TextEditorDecorationType> = {
    none: window.createTextEditorDecorationType({}),
    approve: window.createTextEditorDecorationType({
      gutterIconPath: ctx.asAbsolutePath('res/dark/checkmark.svg'),
    }),
    request_change: window.createTextEditorDecorationType({
      gutterIconPath: ctx.asAbsolutePath('res/dark/review-request-change.svg'),
    }),
    comment: window.createTextEditorDecorationType({
      gutterIconPath: ctx.asAbsolutePath('res/dark/review-comment.svg'),
    }),
    conflict: window.createTextEditorDecorationType({
      gutterIconPath: ctx.asAbsolutePath('res/dark/review-conflict.svg'),
    }),
    missing: window.createTextEditorDecorationType({
      gutterIconPath: ctx.asAbsolutePath('res/dark/empty.svg'),
    }),
  }

  const setDecorationsWithGutter = (
    annotations: DecorationOptionsWithGutter[],
    editor: TextEditor,
  ) => {
    const dict: Record<string, DecorationOptions[]> = {
      none: [],
      approve: [],
      request_change: [],
      comment: [],
      conflict: [],
      missing: [],
    }

    for (const annotation of annotations)
      dict[annotation.gutterType].push(annotation);

    (Object.keys(gutterTypes))
      .forEach(k =>
        editor.setDecorations(gutterTypes[k], dict[k]),
      )
  }

  let _current_usages: KeyUsages | undefined
  let _current_doc: TextDocument | undefined

  function visibleEditors(document: TextDocument) {
    return window.visibleTextEditors.filter(editor => editor.document === document)
  }

  function clear() {
    const document = window.activeTextEditor?.document
    if (!document)
      return

    setHints(document, [])
    for (const editor of visibleEditors(document)) {
      setDecorationsWithGutter([], editor)
      editor.setDecorations(underlineDecorationType, [])
      editor.setDecorations(disappearDecorationType, [])
    }
  }

  function refresh() {
    const editor = window.activeTextEditor
    const document = editor?.document

    if (!editor || !document || _current_doc !== document)
      return

    if (!_current_usages)
      return clear()

    const loader: Loader = CurrentFile.loader
    const { keys, locale, namespace, type: usageType } = _current_usages

    const annotationDelimiter = Config.annotationDelimiter
    const annotationBrackets = Config.annotationBrackets
    const annotations: DecorationOptionsWithGutter[] = []
    const underlines: DecorationOptions[] = []
    const inplaces: DecorationOptions[] = []
    const maxLength = Config.annotationMaxLength

    const sourceLanguage = Config.sourceLanguage
    const useHints = useInlayHints(document)
    // Inlay hints are shared by document, but decorations and selections belong to each editor.
    const editors = useHints ? visibleEditors(document) : [editor]
    const selections = editors.flatMap(view => view.selections)
    const inlayHints: InlayHint[] = []
    // Modifier-controlled hints can disappear without a configuration event.
    const hintMode = useHints ? workspace.getConfiguration('editor.inlayHints', document).get<string>('enabled') : undefined
    const showAnnotations = Config.annotations && hintMode !== 'off'
    const annotationInPlace = Config.annotationInPlace && (!useHints || hintMode === 'on')
    const annotationInPlaceFullMatch = annotationInPlace && Config.annotationInPlaceFullMatch
    const themeAnnotationMissing = Config.themeAnnotationMissing
    const themeAnnotation = Config.themeAnnotation
    const themeAnnotationBorder = Config.themeAnnotationBorder
    const themeAnnotationMissingBorder = Config.themeAnnotationMissingBorder
    const themeAnnotationFullMatch = Config.themeAnnotationInPlaceFullMatch

    const total = keys.length
    for (let i = 0; i < total; i++) {
      const key = keys[i]
      const keypath = namespace
        ? `${namespace}${Global.getNamespaceDelimiter()}${key.key}`
        : key.key

      const range = new Range(
        document.positionAt(key.start),
        document.positionAt(key.end),
      )
      const rangeWithQuotes = key.quoted
        ? new Range(
            range.start.with(undefined, range.start.character - 1),
            range.end.with(undefined, range.end.character + 1),
          )
        : range
      const fullMatchRange = (key.fullMatchStart != null && key.fullMatchEnd != null)
        ? new Range(
            document.positionAt(key.fullMatchStart),
            document.positionAt(key.fullMatchEnd),
          )
        : rangeWithQuotes

      let text: string | undefined
      let missing = false
      let inplace = showAnnotations ? annotationInPlace : false
      let editing = false

      if (usageType === 'locale') {
        inplace = false
        if (locale !== sourceLanguage) {
          text = loader.getValueByKey(keypath, sourceLanguage, maxLength)
          // has source message but not current
          if (!loader.getValueByKey(keypath, locale))
            missing = true
        }
      }
      else {
        const target = annotationInPlaceFullMatch ? fullMatchRange : rangeWithQuotes
        if (annotationInPlace && selections.some(selection =>
          selection.start.line <= target.end.line && selection.end.line >= target.start.line,
        )) {
          editing = true
          inplace = false
        }

        const effectiveMaxLength = annotationInPlaceFullMatch ? 0 : maxLength
        text = loader.getValueByKey(keypath, locale, effectiveMaxLength)
        // fallback to source
        if (!text && locale !== sourceLanguage) {
          text = loader.getValueByKey(keypath, sourceLanguage, effectiveMaxLength)
          missing = true
        }

        // the key might not exist, show key as missing
        if (!text) {
          // Keep unresolved source visible instead of replacing it with itself.
          if (useHints && inplace)
            inplace = false
          else
            text = keypath
          missing = true
        }
      }

      const isSearchMatch = usageType === 'code' && searchDecorations.has(editor, range)
      if (isSearchMatch) {
        editing = true
        inplace = false
      }

      if (text) {
        text = text.replace(/\r?\n/g, ' ')
        if (annotationBrackets)
          text = `${annotationBrackets[0]}${text}${annotationBrackets[1]}`
        if (!inplace)
          text = `${annotationDelimiter}${text}`
      }

      if (editing)
        text = ''

      const isFullMatch = inplace && annotationInPlaceFullMatch
      const color = missing
        ? themeAnnotationMissing
        : isFullMatch ? themeAnnotationFullMatch : themeAnnotation

      const borderColor = missing
        ? themeAnnotationMissingBorder
        : themeAnnotationBorder

      let gutterType = 'none'
      if (missing)
        gutterType = 'missing'

      if (Config.reviewEnabled) {
        const comments = Global.reviews.getComments(keypath, locale)
        gutterType = getCommentState(comments) || gutterType
      }

      if (inplace && locale && text) {
        inplaces.push({
          range: annotationInPlaceFullMatch ? fullMatchRange : rangeWithQuotes,
        })
      }
      else if (usageType === 'code' && !isSearchMatch) {
        underlines.push({
          range,
        })
      }

      const decorationRange = (inplace && annotationInPlaceFullMatch) ? fullMatchRange : rangeWithQuotes
      const contentText = (showAnnotations && locale) ? text : ''
      if (useHints) {
        if (contentText) {
          const hint = new InlayHint(decorationRange.end, contentText)
          hint.paddingLeft = !inplace
          inlayHints.push(hint)
        }
        if (gutterType !== 'none')
          annotations.push({ range: decorationRange, gutterType })
        continue
      }
      annotations.push({
        range: decorationRange,
        renderOptions: {
          after: {
            color,
            contentText,
            fontStyle: 'normal',
            border: inplace ? `0.5px solid ${borderColor}; border-radius: 2px;` : '',
          },
        },
        gutterType,
      })
    }

    setHints(document, inlayHints)
    for (const view of editors) {
      setDecorationsWithGutter(annotations, view)
      view.setDecorations(underlineDecorationType, underlines)
      view.setDecorations(disappearDecorationType, inplaces)
    }
  }

  function update() {
    _current_usages = undefined
    _current_doc = undefined

    if (!Global.enabled)
      return clear()

    const document = window.activeTextEditor?.document

    if (!document)
      return

    const isLocaleFile = CurrentFile.loader.files.some(f => f?.filepath === document.uri.fsPath)
    if (!Global.isLanguageIdSupported(document.languageId) && !isLocaleFile)
      return

    _current_doc = document
    _current_usages = KeyDetector.getUsages(document, CurrentFile.loader)
    refresh()
  }

  const throttledUpdate = throttle(() => update(), THROTTLE_DELAY)
  const throttledRefresh = throttle(() => refresh(), THROTTLE_DELAY)

  const disposables: Disposable[] = [
    hintsChanged,
    languages.registerInlayHintsProvider('*', {
      onDidChangeInlayHints: hintsChanged.event,
      provideInlayHints(document, range) {
        const cached = hints.get(document)
        if (!Global.enabled || cached?.version !== document.version || !Config.annotations || !useInlayHints(document))
          return []
        return cached.items.filter(hint => range.contains(hint.position))
      },
    }),
    workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('editor.experimentalGpuAcceleration')
        || event.affectsConfiguration('editor.inlayHints.enabled')
        || event.affectsConfiguration('i18n-ally-next')) {
        for (const editor of window.visibleTextEditors) {
          if (editor !== window.activeTextEditor && hints.has(editor.document)) {
            editor.setDecorations(disappearDecorationType, [])
            if (editor.document !== window.activeTextEditor?.document)
              hints.delete(editor.document)
          }
        }
        update()
        if (!window.activeTextEditor || !hints.has(window.activeTextEditor.document))
          hintsChanged.fire()
      }
    }),
    { dispose() {
      throttledUpdate.cancel()
      throttledRefresh.cancel()
    } },
  ]
  CurrentFile.loader.onDidChange(throttledUpdate, null, disposables)
  searchDecorations.onDidChange(throttledRefresh, null, disposables)
  Global.reviews.onDidChange(throttledUpdate, null, disposables)
  window.onDidChangeActiveTextEditor(throttledUpdate, null, disposables)
  window.onDidChangeVisibleTextEditors(() => {
    if (_current_doc && useInlayHints(_current_doc))
      throttledRefresh()
  }, null, disposables)
  window.onDidChangeTextEditorSelection(({ textEditor }) => {
    if (textEditor.document === window.activeTextEditor?.document && Config.annotationInPlace)
      throttledRefresh()
  }, null, disposables)
  workspace.onDidChangeTextDocument(
    (e) => {
      if (hints.has(e.document) && e.document !== window.activeTextEditor?.document) {
        for (const editor of visibleEditors(e.document))
          editor.setDecorations(disappearDecorationType, [])
        setHints(e.document, [])
      }
      if (e.document === window.activeTextEditor?.document) {
        _current_doc = undefined
        throttledUpdate()
      }
    },
    null,
    disposables,
  )

  // hover
  disposables.push(languages.registerHoverProvider('*', {
    async provideHover(document, position) {
      if (document !== _current_doc || !_current_usages)
        return

      const offset = document.offsetAt(position)
      const isLocale = _current_usages.type === 'locale'
      const key = _current_usages.keys.find(k => KeyDetector.hasOffset(k, offset, isLocale))
      if (!key)
        return

      const keypath = KeyDetector.getKeypath(key.key, _current_usages.namespace)
      const markdown = await createHover(keypath, Config.annotationMaxLength, undefined, _current_usages.keys.indexOf(key), isLocale)
      if (!markdown)
        return

      return new Hover(
        markdown,
        KeyDetector.getRange(document, key, isLocale),
      )
    },
  }))

  update()

  return disposables
}

export default annotation
