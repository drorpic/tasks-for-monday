type Child = Node | string | null | false | undefined
type Props = Record<string, unknown>

/** Text always lands as text nodes, so a task name can never become markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value as EventListener)
    else if (name === 'color') node.style.setProperty('--c', String(value))
    else if (name === 'value') (node as unknown as { value: unknown }).value = value
    else node.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children) if (child) node.append(child)
  return node
}

export function select(
  props: Props,
  options: { value: string; label: string }[],
  value: string
): HTMLSelectElement {
  const node = el('select', props, ...options.map((each) => el('option', { value: each.value }, each.label)))
  node.value = value
  return node
}

const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5',
  refresh: 'M20 5v5h-5M4 19v-5h5M5.5 9a7.5 7.5 0 0 1 13-2.5L20 10M4 14l1.500 3.500a7.5 7.5 0 0 0 13-2.500',
  filter: 'M3 8h9M18 8h3M3 16h3M12 16h9M15 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M9 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  plus: 'M12 5v14M5 12h14',
  check: 'M6 12.500l4 4 8-9',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  chevron: 'M6 9l6 6 6-6',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  hash: 'M10 4L7 20M17 4l-3 16M4 9h16M4 15h16',
  done: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 12l3 3 5-6'
}

export function icon(name: keyof typeof PATHS, size = 18): SVGSVGElement {
  const space = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(space, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(space, 'path')
  path.setAttribute('d', PATHS[name])
  svg.append(path)
  return svg
}
