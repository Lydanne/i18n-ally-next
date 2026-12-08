import type { ParserPlugin } from '@babel/parser'
import type { CallExpression, Node } from '@babel/types'
import type { KeyInDocument } from '~/core'
import { parse } from '@babel/parser'
// @ts-ignore -- @babel/traverse has no bundled declarations in this project
import traverse from '@babel/traverse'

interface SelectorOptions {
  react: boolean
  defaultNamespace?: string
  namespaceEnabled: boolean
  strict: boolean
}

interface TranslationScope {
  namespaces?: string[]
  keyPrefix?: string
}

interface AstPath {
  node: Node
  parentPath?: AstPath
  scope: AstScope
}

interface AstScope {
  getBinding: (name: string) => { constant: boolean, path: AstPath } | undefined
}

const reactModules = ['react-i18next', 'next-i18next']
const coreModules = ['i18next']
const coreNames = ['i18next', 'i18n', 'req']
const supportedLanguages = ['typescript', 'typescriptreact', 'javascript', 'javascriptreact']
let lastSelection: {
  text: string
  languageId: string
  options: SelectorOptions
  keys: KeyInDocument[]
} | undefined

function unwrap(node?: Node | null): Node | undefined {
  while (node?.type === 'TSAsExpression' || node?.type === 'TSTypeAssertion' || node?.type === 'TSNonNullExpression'
    || node?.type === 'TSSatisfiesExpression' || node?.type === 'ParenthesizedExpression') {
    node = node.expression
  }
  return node ?? undefined
}

function staticString(node?: Node | null) {
  const value = unwrap(node)
  if (value?.type === 'StringLiteral')
    return value.value
  if (value?.type === 'TemplateLiteral' && !value.expressions.length)
    return value.quasis[0].value.cooked ?? undefined
}

function propertyName(node: Node, computed: boolean) {
  if (!computed && node.type === 'Identifier')
    return node.name
  if (computed && node.type === 'NumericLiteral')
    return String(node.value)
  return staticString(node)
}

function readOption(options: Node | null | undefined, name: string): Node | null | undefined {
  if (!options)
    return undefined
  if (options.type !== 'ObjectExpression')
    return null

  for (let i = options.properties.length - 1; i >= 0; i--) {
    const property = options.properties[i]
    if (property.type === 'SpreadElement')
      return null
    const key = propertyName(property.key, property.computed)
    if (key === name)
      return property.type === 'ObjectProperty' ? property.value : null
    if (key === undefined && property.computed)
      return null
  }
}

function staticNamespaces(node?: Node) {
  const value = unwrap(node)
  if (value?.type === 'ArrayExpression') {
    const names = value.elements.map(staticString)
    if (names.every((name): name is string => Boolean(name)))
      return names
  }
  const name = staticString(value)
  if (name)
    return [name]
}

function readScope(namespace?: Node | null, prefix?: Node | null): TranslationScope | undefined {
  if (namespace?.type === 'NullLiteral' || (namespace?.type === 'Identifier' && namespace.name === 'undefined'))
    namespace = undefined

  const namespaces = namespace === undefined ? undefined : staticNamespaces(namespace ?? undefined)
  const keyPrefix = prefix === undefined ? undefined : staticString(prefix)
  if ((namespace !== undefined && namespaces === undefined) || (prefix !== undefined && keyPrefix === undefined))
    return undefined
  return { namespaces, keyPrefix }
}

function isImport(binding: AstPath | undefined, modules: string[], name?: string) {
  const declaration = binding?.parentPath?.node
  const specifier = binding?.node
  if (declaration?.type !== 'ImportDeclaration' || declaration.importKind === 'type' || !modules.includes(declaration.source.value))
    return false
  if (name === undefined)
    return specifier?.type === 'ImportDefaultSpecifier' || specifier?.type === 'ImportNamespaceSpecifier'
  return specifier?.type === 'ImportSpecifier' && specifier.importKind !== 'type'
    && propertyName(specifier.imported, false) === name
}

function isUseTranslation(node: CallExpression, scope: AstScope) {
  const callee = node.callee
  if (callee.type === 'Identifier') {
    const binding = scope.getBinding(callee.name)
    return binding ? isImport(binding.path, reactModules, 'useTranslation') : callee.name === 'useTranslation'
  }
  return callee.type === 'MemberExpression' && callee.object.type === 'Identifier'
    && propertyName(callee.property, callee.computed) === 'useTranslation'
    && isImport(scope.getBinding(callee.object.name)?.path, reactModules)
}

function getHookScope(binding: AstPath | undefined, name: string, member: boolean) {
  const declaration = binding?.node
  if (!binding || declaration?.type !== 'VariableDeclarator')
    return undefined
  const init = unwrap(declaration.init)
  if (init?.type !== 'CallExpression' || !isUseTranslation(init, binding.scope))
    return undefined

  const pattern = declaration.id
  const isTranslator = member
    ? pattern.type === 'Identifier' && pattern.name === name
    : (pattern.type === 'ArrayPattern' && pattern.elements[0]?.type === 'Identifier' && pattern.elements[0].name === name)
      || (pattern.type === 'ObjectPattern' && pattern.properties.some(property => property.type === 'ObjectProperty'
        && propertyName(property.key, property.computed) === 't' && property.value.type === 'Identifier' && property.value.name === name))
  if (!isTranslator)
    return undefined

  return readScope(init.arguments[0], readOption(unwrap(init.arguments[1]), 'keyPrefix'))
}

function getTranslationScope(path: AstPath, react: boolean): TranslationScope | undefined {
  if (path.node.type !== 'CallExpression')
    return undefined
  const callee = path.node.callee
  if (callee.type === 'Identifier') {
    const binding = path.scope.getBinding(callee.name)
    if (isImport(binding?.path, coreModules, 't'))
      return {}
    if (react && binding?.constant)
      return getHookScope(binding.path, callee.name, false)
  }
  else if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && propertyName(callee.property, callee.computed) === 't') {
    const name = callee.object.name
    const binding = path.scope.getBinding(name)
    if (isImport(binding?.path, coreModules) || (!binding && coreNames.includes(name)))
      return {}
    if (react && binding?.constant)
      return getHookScope(binding.path, name, true)
  }
}

function readSelector(selector?: Node) {
  const fn = unwrap(selector)
  if ((fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression')
    || fn.params.length !== 1 || fn.params[0].type !== 'Identifier' || fn.async || fn.generator) {
    return undefined
  }

  const param = fn.params[0].name
  let body = unwrap(fn.body)
  if (body?.type === 'BlockStatement') {
    const [statement] = body.body
    if (body.body.length !== 1 || statement?.type !== 'ReturnStatement')
      return undefined
    body = unwrap(statement.argument)
  }

  const parts: string[] = []
  let node = body
  while (node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression') {
    const property = propertyName(node.property, node.computed)
    if (property === undefined)
      return undefined
    parts.push(property)
    node = unwrap(node.object)
  }
  if (node?.type !== 'Identifier' || node.name !== param || !parts.length || body?.start == null || body?.end == null)
    return undefined
  return { parts: parts.reverse(), start: body.start, end: body.end }
}

function selectorUsage(node: CallExpression, selector: NonNullable<ReturnType<typeof readSelector>>, scope: TranslationScope, config: SelectorOptions): KeyInDocument | undefined {
  const callOptions = unwrap(node.arguments[1])
  const override = readScope(readOption(callOptions, 'ns'), readOption(callOptions, 'keyPrefix'))
  if (!override)
    return undefined

  const namespaces = override.namespaces ?? scope.namespaces ?? (config.defaultNamespace ? [config.defaultNamespace] : [])
  const { parts, start, end } = selector
  let namespace = namespaces[0]
  const keyPrefix = override.keyPrefix ?? scope.keyPrefix
  const eligibleNamespaces = config.strict ? namespaces : namespaces.slice(1)
  if (config.namespaceEnabled && parts.length > 1 && eligibleNamespaces.includes(parts[0])) {
    if (keyPrefix)
      return undefined
    namespace = parts.shift()!
  }
  if (keyPrefix)
    parts.unshift(keyPrefix)
  const path = parts.join('.')

  return {
    key: config.namespaceEnabled && namespace ? `${namespace.replace(/\//g, '.')}:${path}` : path,
    start,
    end,
    quoted: false,
    syntax: 'i18next-selector',
    fullMatchStart: node.start ?? undefined,
    fullMatchEnd: node.end ?? undefined,
  }
}

function parseSelectorKeys(text: string, languageId: string, options: SelectorOptions): KeyInDocument[] {
  const plugins: ParserPlugin[] = ['decorators-legacy']
  if (languageId !== 'typescript')
    plugins.push('jsx')
  if (languageId.startsWith('typescript'))
    plugins.push('typescript')

  const keys: KeyInDocument[] = []
  try {
    const ast = parse(text, { sourceType: 'unambiguous', plugins, errorRecovery: true })
    traverse(ast, {
      CallExpression(path: AstPath & { node: CallExpression }) {
        const selector = readSelector(path.node.arguments[0])
        if (!selector)
          return
        const scope = getTranslationScope(path, options.react)
        if (!scope)
          return
        const usage = selectorUsage(path.node, selector, scope, options)
        if (usage)
          keys.push(usage)
      },
    })
  }
  catch {
    // Incomplete or unsupported input should not create speculative references.
    return []
  }
  return keys
}

export function findI18nextSelectorKeys(text: string, languageId: string | undefined, options: SelectorOptions): KeyInDocument[] {
  if (!languageId || !supportedLanguages.includes(languageId))
    return []

  if (lastSelection?.text === text && lastSelection.languageId === languageId
    && lastSelection.options.react === options.react && lastSelection.options.strict === options.strict
    && lastSelection.options.namespaceEnabled === options.namespaceEnabled
    && lastSelection.options.defaultNamespace === options.defaultNamespace) {
    return lastSelection.keys
  }

  if ((!text.includes('=>') && !text.includes('function')) || !/\b(?:t|useTranslation)\b/.test(text))
    return []

  const keys = parseSelectorKeys(text, languageId, options)
  lastSelection = { text, languageId, options: { ...options }, keys }
  return keys
}
