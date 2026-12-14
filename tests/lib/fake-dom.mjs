/**
 * Minimal DOM stub shared by the client-module suites (styles / star-row).
 *
 * Not a suite: it only models what those modules touch -- createElement,
 * createElementNS, a style-injection head, getElementById, a style selector for
 * style[data-plugin-css="..."], appendChild/replaceChild links and listeners.
 */

function makeElement(tagName, nodes) {
  const el = {
    tagName: String(tagName).toUpperCase(),
    children: [],
    attributes: Object.create(null),
    dataset: Object.create(null),
    listeners: Object.create(null),
    style: Object.create(null),
    parentNode: null,
    id: '',
    className: '',
    textContent: '',
    appendChild(child) {
      if (child !== null && typeof child === 'object') child.parentNode = el
      el.children.push(child)
      return child
    },
    setAttribute(name, value) {
      el.attributes[name] = String(value)
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el.attributes, name) ? el.attributes[name] : null
    },
    addEventListener(type, fn) {
      if (el.listeners[type] === undefined) el.listeners[type] = []
      el.listeners[type].push(fn)
    },
    replaceChild(next, prev) {
      const index = el.children.indexOf(prev)
      if (index < 0) return null
      el.children[index] = next
      next.parentNode = el
      prev.parentNode = null
      return prev
    },
  }
  nodes.push(el)
  return el
}

/** Build a fake document; every created node is registered for id/selector lookup. */
export function createFakeDocument(options) {
  const opts = options || {}
  const nodes = []
  const head = makeElement('head', nodes)
  return {
    documentElement: { lang: opts.lang || '' },
    head,
    nodes,
    createElement(tag) {
      return makeElement(tag, nodes)
    },
    createElementNS(_ns, tag) {
      return makeElement(tag, nodes)
    },
    getElementById(id) {
      for (const n of nodes) if (n.id === id) return n
      return null
    },
    querySelector(selector) {
      const m = /^style\[data-plugin-css="(.*)"\]$/.exec(selector)
      if (m === null) return null
      for (const n of nodes) if (n.tagName === 'STYLE' && n.dataset.pluginCss === m[1]) return n
      return null
    },
    querySelectorAll() {
      return []
    },
  }
}

/** Depth-first collect of every descendant matching the predicate. */
export function findBy(root, predicate, out) {
  const acc = out || []
  for (const child of root.children || []) {
    if (predicate(child)) acc.push(child)
    findBy(child, predicate, acc)
  }
  return acc
}

/** Map-backed localStorage stand-in. */
export function makeStorage(seed) {
  const map = new Map(Object.entries(seed || {}))
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
    has(key) {
      return map.has(key)
    },
  }
}

/** Run fn with the given globals patched, restoring (or deleting) them afterwards. */
export function withGlobals(patch, fn) {
  const saved = {}
  const keys = Object.keys(patch)
  for (const key of keys) {
    saved[key] = globalThis[key]
    globalThis[key] = patch[key]
  }
  try {
    return fn()
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete globalThis[key]
      else globalThis[key] = saved[key]
    }
  }
}
