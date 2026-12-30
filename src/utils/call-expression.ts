/**
 * 从左括号向前查找调用名。正则可能只匹配了 ".formatMessage"，
 * 因此需要越过匹配起点，包含 intl 或 this.intl 等完整成员链。
 */
export function findCallExpressionStart(text: string, matchIndex: number, matchString: string): number {
  const parenIndex = matchString.lastIndexOf('(')
  if (parenIndex < 0)
    return matchIndex
  let i = matchIndex + parenIndex - 1
  while (i >= matchIndex && /[\w$]/.test(text[i]))
    i--
  // Only cross a member separator when there is an identifier before it.
  while (text[i] === '.') {
    const end = i - (text[i - 1] === '?' ? 2 : 1)
    if (end < 0 || !/[\w$]/.test(text[end]))
      break
    i = end
    while (i >= 0 && /[\w$]/.test(text[i]))
      i--
  }
  return i + 1
}

/**
 * 从给定位置向后扫描，找到函数调用表达式的右括号位置
 * 处理嵌套括号和字符串内的括号
 */
export function findCallExpressionEnd(text: string, pos: number): number {
  let depth = 1
  let i = pos
  while (i < text.length && depth > 0) {
    const ch = text[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i++
      while (i < text.length && text[i] !== ch) {
        if (text[i] === '\\')
          i++
        i++
      }
    }
    else if (ch === '(') {
      depth++
    }
    else if (ch === ')') {
      depth--
      if (depth === 0)
        return i + 1
    }
    i++
  }
  return pos
}
