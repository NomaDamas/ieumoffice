export interface XmlTextNode {
  readonly kind: 'text'
  text: string
  parent: XmlElement | null
}

export interface XmlElement {
  readonly kind: 'element'
  tag: string
  localName: string
  attrs: Map<string, string>
  children: XmlNode[]
  parent: XmlElement | null
}

export type XmlNode = XmlElement | XmlTextNode

export interface XmlDocument {
  declaration: string | null
  root: XmlElement
}

export function localNameOf(tag: string): string {
  const idx = tag.indexOf(':')
  return idx >= 0 ? tag.slice(idx + 1) : tag
}

export function decodeXmlEntities(raw: string): string {
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      if (entity === 'amp') return '&'
      if (entity === 'lt') return '<'
      if (entity === 'gt') return '>'
      if (entity === 'quot') return '"'
      if (entity === 'apos') return "'"
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const code = Number.parseInt(entity.slice(2), 16)
        return Number.isFinite(code) ? String.fromCodePoint(code) : match
      }
      if (entity.startsWith('#')) {
        const code = Number.parseInt(entity.slice(1), 10)
        return Number.isFinite(code) ? String.fromCodePoint(code) : match
      }
      return match
    },
  )
}

export function encodeXmlText(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function encodeXmlAttr(raw: string): string {
  return encodeXmlText(raw).replaceAll('"', '&quot;')
}

export function createXmlElement(
  tag: string,
  attrs?: Record<string, string>,
  children?: XmlNode[],
): XmlElement {
  const el: XmlElement = {
    kind: 'element',
    tag,
    localName: localNameOf(tag),
    attrs: new Map(Object.entries(attrs ?? {})),
    children: [],
    parent: null,
  }
  if (children) {
    for (const child of children) appendChild(el, child)
  }
  return el
}

export function createXmlText(text: string): XmlTextNode {
  return { kind: 'text', text, parent: null }
}

export function appendChild(parent: XmlElement, node: XmlNode): void {
  if (node.parent) removeNode(node)
  node.parent = parent
  parent.children.push(node)
}

export function insertBefore(parent: XmlElement, node: XmlNode, ref: XmlNode | null): void {
  if (node.parent) removeNode(node)
  node.parent = parent
  if (!ref) {
    parent.children.push(node)
    return
  }
  const idx = parent.children.indexOf(ref)
  if (idx < 0) parent.children.push(node)
  else parent.children.splice(idx, 0, node)
}

export function removeNode(node: XmlNode): void {
  if (!node.parent) return
  const idx = node.parent.children.indexOf(node)
  if (idx >= 0) node.parent.children.splice(idx, 1)
  node.parent = null
}

export function cloneXmlElement(el: XmlElement): XmlElement {
  const copy = createXmlElement(el.tag)
  for (const [k, v] of el.attrs) copy.attrs.set(k, v)
  for (const child of el.children) {
    if (child.kind === 'text') {
      appendChild(copy, createXmlText(child.text))
    } else {
      appendChild(copy, cloneXmlElement(child))
    }
  }
  return copy
}

function parseAttributes(attrText: string): Map<string, string> {
  const attrs = new Map<string, string>()
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m: RegExpExecArray | null
  while ((m = re.exec(attrText)) !== null) {
    const value = m[2] !== undefined ? m[2] : (m[3] ?? '')
    attrs.set(m[1]!, decodeXmlEntities(value))
  }
  return attrs
}

export function parseXml(source: string): XmlDocument {
  let pos = 0
  let declaration: string | null = null
  const len = source.length
  const stack: XmlElement[] = []
  let root: XmlElement | null = null

  while (pos < len) {
    const lt = source.indexOf('<', pos)
    if (lt < 0) {
      if (stack.length > 0 && pos < len) {
        const text = decodeXmlEntities(source.slice(pos))
        if (text.length > 0) appendChild(stack[stack.length - 1]!, createXmlText(text))
      }
      break
    }
    if (lt > pos && stack.length > 0) {
      const text = decodeXmlEntities(source.slice(pos, lt))
      if (text.length > 0) appendChild(stack[stack.length - 1]!, createXmlText(text))
    }
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2)
      if (end < 0) break
      const rawDecl = source.slice(lt, end + 2)
      if (rawDecl.startsWith('<?xml') && declaration === null) declaration = rawDecl
      pos = end + 2
      continue
    }
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      if (end < 0) break
      pos = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9)
      if (end < 0) break
      if (stack.length > 0) {
        appendChild(stack[stack.length - 1]!, createXmlText(source.slice(lt + 9, end)))
      }
      pos = end + 3
      continue
    }
    if (source.startsWith('<!', lt)) {
      const end = source.indexOf('>', lt + 2)
      if (end < 0) break
      pos = end + 1
      continue
    }
    if (source.startsWith('</', lt)) {
      const end = source.indexOf('>', lt + 2)
      if (end < 0) break
      const closeTag = source.slice(lt + 2, end).trim()
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.tag === closeTag || stack[i]!.localName === localNameOf(closeTag)) {
          stack.length = i
          break
        }
      }
      pos = end + 1
      continue
    }

    let gt = lt + 1
    let quote: string | null = null
    while (gt < len) {
      const ch = source[gt]!
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      gt += 1
    }
    if (gt >= len) break

    const rawTag = source.slice(lt + 1, gt)
    const selfClosing = rawTag.endsWith('/')
    const inner = (selfClosing ? rawTag.slice(0, -1) : rawTag).trim()
    const spaceIdx = inner.search(/\s/)
    const tagName = spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner
    const attrPart = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : ''

    const el: XmlElement = {
      kind: 'element',
      tag: tagName,
      localName: localNameOf(tagName),
      attrs: parseAttributes(attrPart),
      children: [],
      parent: null,
    }
    if (stack.length > 0) {
      appendChild(stack[stack.length - 1]!, el)
    } else if (!root) {
      root = el
    }
    if (!selfClosing) stack.push(el)
    pos = gt + 1
  }

  if (!root) {
    throw new Error('XML document has no root element')
  }
  return { declaration, root }
}

function serializeElement(el: XmlElement): string {
  let attrStr = ''
  for (const [k, v] of el.attrs) {
    attrStr += ` ${k}="${encodeXmlAttr(v)}"`
  }
  if (el.children.length === 0) {
    return `<${el.tag}${attrStr}/>`
  }
  let inner = ''
  for (const child of el.children) {
    inner += child.kind === 'text' ? encodeXmlText(child.text) : serializeElement(child)
  }
  return `<${el.tag}${attrStr}>${inner}</${el.tag}>`
}

export function serializeXml(doc: XmlDocument): string {
  const decl = doc.declaration ? `${doc.declaration}\n` : ''
  return `${decl}${serializeElement(doc.root)}`
}

export function childElements(el: XmlElement, localName?: string): XmlElement[] {
  const out: XmlElement[] = []
  for (const child of el.children) {
    if (child.kind !== 'element') continue
    if (localName === undefined || child.localName === localName) out.push(child)
  }
  return out
}

export function firstChildElement(el: XmlElement, localName: string): XmlElement | undefined {
  for (const child of el.children) {
    if (child.kind === 'element' && child.localName === localName) return child
  }
  return undefined
}

export function descendants(el: XmlElement, localName?: string): XmlElement[] {
  const out: XmlElement[] = []
  const walk = (node: XmlElement): void => {
    for (const child of node.children) {
      if (child.kind !== 'element') continue
      if (localName === undefined || child.localName === localName) out.push(child)
      walk(child)
    }
  }
  walk(el)
  return out
}

export function hasAncestor(el: XmlElement, localName: string, stopAt?: XmlElement): boolean {
  let cur = el.parent
  while (cur && cur !== stopAt) {
    if (cur.localName === localName) return true
    cur = cur.parent
  }
  return false
}

export function hwpTextOfT(tEl: XmlElement): string {
  let out = ''
  for (const child of tEl.children) {
    if (child.kind === 'text') {
      out += child.text
    } else if (child.localName === 'lineBreak') {
      out += '\n'
    } else if (
      child.localName === 'nbSpace' ||
      child.localName === 'fwSpace' ||
      child.localName === 'tab'
    ) {
      out += ' '
    }
  }
  return out
}

export function hwpDirectParagraphText(pEl: XmlElement): string {
  let out = ''
  for (const run of childElements(pEl, 'run')) {
    for (const t of childElements(run, 't')) {
      out += hwpTextOfT(t)
    }
  }
  return out
}

export function hwpSubtreeText(el: XmlElement): string {
  return descendants(el, 't').map(hwpTextOfT).join('')
}
