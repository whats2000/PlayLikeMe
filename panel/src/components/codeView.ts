// The code of one file as CodeMirror draws it, to read only: line numbers, colours, lines picked by
// their numbers or by selecting their text, the button under them, the matches of a search, and a box
// for every mark on its lines. What is picked, marked and found is the reader's (CodeReader.vue); this
// draws it, and tells which lines a press took.
import { LanguageSupport, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { pythonLanguage } from '@codemirror/lang-python'
import { SearchCursor } from '@codemirror/search'
import { EditorState, RangeSet, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutterLineClass, gutters, layer, lineNumbers, ViewPlugin, WidgetType, type DecorationSet, type LayerMarker } from '@codemirror/view'
import { styleTags, tags } from '@lezer/highlight'

export interface Lines {
  from: number
  to: number
}
/** a mark on some lines: its ref and name, as every markable thing of the panel has them */
export interface LineBox extends Lines {
  ref: string
  name: string
}
export interface Look {
  picked: Lines | null
  /** the words on the button under the lines picked; null: no button */
  ask: string | null
  boxes: LineBox[]
  /** the matches of a search, and the one stood on */
  hits: { from: number; to: number }[]
  hit: number
}
export interface CodeViewOptions {
  /** what the reader is called, for a screen reader */
  label: string
  /** a press took these lines (null: a click that takes none); `done`: the button is up again */
  onPick(lines: Lines | null, done: boolean): void
  onAsk(): void
  /** the mark one line makes */
  lineMark(n: number): { ref: string; name: string }
}

// a string that stands alone says what the code does, as a comment
const python = new LanguageSupport(pythonLanguage.configure({ props: [styleTags({ 'ExpressionStatement/String': tags.docString })] }))
const colours = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.comment, tags.docString], color: 'var(--muted)' },
    { tag: tags.string, color: 'var(--accent)' },
    { tag: [tags.keyword, tags.bool, tags.null], color: 'var(--review)' },
    { tag: tags.self, color: 'inherit' },
  ]),
)

const NONE: Look = { picked: null, ask: null, boxes: [], hits: [], hit: -1 }
const setLook = StateEffect.define<Partial<Look>>()
const lookField = StateField.define<Look>({
  create: () => NONE,
  update: (v, tr) => tr.effects.reduce((l, e) => (e.is(setLook) ? { ...l, ...e.value } : l), v),
})

const ROBOT =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" /></svg>'
/** the button under the last line picked: it is drawn over the lines after it, and moves none */
class Ask extends WidgetType {
  constructor(
    readonly words: string,
    readonly run: () => void,
  ) {
    super()
  }
  eq(o: Ask): boolean {
    return o.words === this.words
  }
  toDOM(): HTMLElement {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'cr-ask'
    b.dataset.a = 'ask-lines'
    b.dataset.markSkip = ''
    b.innerHTML = ROBOT
    const s = document.createElement('span')
    s.textContent = this.words
    b.append(s)
    b.addEventListener('click', this.run)
    return b
  }
}

class OnGutter extends GutterMarker {
  elementClass = 'cr-on'
}
const onGutter = new OnGutter()

/** a mark's box on its lines. The layer it is in is empty, so its picture is of the code itself. */
class BoxMarker implements LayerMarker {
  constructor(
    readonly b: LineBox,
    readonly top: number,
    readonly width: number,
    readonly height: number,
  ) {}
  eq(o: LayerMarker): boolean {
    return o instanceof BoxMarker && o.b.ref === this.b.ref && o.b.name === this.b.name && o.top === this.top && o.width === this.width && o.height === this.height
  }
  draw(): HTMLElement {
    const el = document.createElement('div')
    Object.assign(el.dataset, { mark: this.b.ref, markName: this.b.name, markOver: '.cm-scroller' })
    Object.assign(el.style, { left: '0', top: `${this.top}px`, width: `${this.width}px`, height: `${this.height}px` })
    return el
  }
}

const lineOf = (doc: Text, n: number) => doc.line(Math.max(1, Math.min(doc.lines, n)))

/** every place `q` is in `doc`, capitals or not */
export function findAll(doc: Text, q: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  if (!q) return out
  const low = (s: string) => s.toLowerCase()
  const c = new SearchCursor(doc, q, 0, doc.length, low)
  while (!c.next().done && out.length < 1000) out.push({ ...c.value })
  return out
}

export class CodeView {
  readonly view: EditorView
  private off: (() => void)[] = []
  /** the end of the lines picked that stays when they are stretched */
  private anchor = 0

  constructor(
    parent: HTMLElement,
    private readonly o: CodeViewOptions,
  ) {
    this.view = new EditorView({ parent, state: this.stateOf('', false) })
    // the text selected with the pointer: its whole lines, once the button is up (after CodeMirror's own)
    const up = () => {
      if (!this.selecting) return
      this.selecting = false
      this.fromText()
    }
    window.addEventListener('mouseup', up)
    this.off.push(() => window.removeEventListener('mouseup', up))
  }
  private selecting = false

  private stateOf(doc: string, py: boolean): EditorState {
    const marks = Decoration.mark({ class: 'cr-hit' })
    const markOn = Decoration.mark({ class: 'cr-hit cr-hit-on' })
    const lineOn = Decoration.line({ class: 'cr-on' })
    const extensions: Extension[] = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': this.o.label, 'aria-readonly': 'true' }),
      EditorView.lineWrapping,
      EditorState.tabSize.of(4),
      gutters({ fixed: false }),
      lineNumbers({
        domEventHandlers: {
          mousedown: (_v, line, e) => this.fromNumber(this.view.state.doc.lineAt(line.from).number, e as MouseEvent),
        },
      }),
      lookField,
      EditorView.decorations.compute([lookField], (st) => {
        const { picked, hits, hit, ask } = st.field(lookField)
        const out = hits.map((h, i) => (i === hit ? markOn : marks).range(h.from, h.to))
        if (picked) {
          for (let n = picked.from; n <= Math.min(picked.to, st.doc.lines); n++) out.push(lineOn.range(st.doc.line(n).from))
          if (ask) out.push(Decoration.widget({ widget: new Ask(ask, this.o.onAsk), side: 1 }).range(lineOf(st.doc, picked.to).to))
        }
        return Decoration.set(out, true)
      }),
      gutterLineClass.compute([lookField], (st) => {
        const { picked } = st.field(lookField)
        if (!picked) return RangeSet.empty
        const out = []
        for (let n = picked.from; n <= Math.min(picked.to, st.doc.lines); n++) out.push(onGutter.range(st.doc.line(n).from))
        return RangeSet.of(out)
      }),
      layer({
        above: true,
        class: 'cr-boxes',
        update: (u) => u.startState.field(lookField).boxes !== u.state.field(lookField).boxes,
        markers: (v) => {
          const base = v.documentTop - v.scrollDOM.getBoundingClientRect().top + v.scrollDOM.scrollTop
          return v.state.field(lookField).boxes.map((b) => {
            const top = v.lineBlockAt(lineOf(v.state.doc, b.from).from).top
            return new BoxMarker(b, base + top, v.scrollDOM.clientWidth, v.lineBlockAt(lineOf(v.state.doc, b.to).from).bottom - top)
          })
        },
      }),
      // each line on screen can be marked by itself
      ViewPlugin.define(
        (v) => ({
          lines: this.markable(v),
          update(u) {
            if (u.docChanged || u.viewportChanged) this.lines = build(u.view)
          },
        }),
        { decorations: (p) => p.lines },
      ),
      EditorView.domEventHandlers({
        mousedown: (e) => {
          this.selecting = e.button === 0
          return false
        },
        copy: (e, v) => this.copy(e, v),
      }),
      ...(py ? [python, colours] : []),
    ]
    const build = (v: EditorView) => this.markable(v)
    return EditorState.create({ doc, extensions })
  }
  private markable(v: EditorView): DecorationSet {
    const out = []
    for (const r of v.visibleRanges)
      for (let p = r.from; p <= r.to; ) {
        const l = v.state.doc.lineAt(p)
        const m = this.o.lineMark(l.number)
        out.push(Decoration.line({ attributes: { 'data-mark': m.ref, 'data-mark-name': m.name } }).range(l.from))
        p = l.to + 1
      }
    return Decoration.set(out)
  }

  /** Another file: from its top, nothing picked. */
  show(text: string, py: boolean): void {
    this.anchor = 0
    this.view.setState(this.stateOf(text, py))
  }
  look(l: Partial<Look>): void {
    if (l.picked) {
      // lines given from outside: they are stretched from their first
      if (this.anchor !== l.picked.from && this.anchor !== l.picked.to) this.anchor = l.picked.from
    } else if (l.picked === null) this.anchor = 0
    this.view.dispatch({ effects: setLook.of(l) })
  }
  get lines(): number {
    return this.view.state.doc.lines
  }
  /** line `n` near the top, with a little of what is before it */
  toLine(n: number): void {
    this.view.dispatch({ effects: EditorView.scrollIntoView(lineOf(this.view.state.doc, n).from, { y: 'start', yMargin: 36 }) })
  }
  /** just into view */
  reveal(from: number, y: 'nearest' | 'center' = 'nearest'): void {
    this.view.dispatch({ effects: EditorView.scrollIntoView(from, { y, yMargin: 40 }) })
  }
  focus(): void {
    this.view.contentDOM.focus({ preventScroll: true })
  }
  /** Shift+↑ ↓: one line more, or one less. With nothing picked, from the first line in view. */
  stretch(dir: 1 | -1, picked: Lines | null): void {
    const top = this.view.scrollDOM.scrollTop + 10 - this.view.documentPadding.top
    const first = this.view.state.doc.lineAt(this.view.lineBlockAtHeight(Math.max(0, top)).from).number
    if (!picked) this.anchor = first
    const head = !picked ? first : (this.anchor === picked.from ? picked.to : picked.from) + dir
    const n = Math.max(1, Math.min(this.lines, head))
    this.span(n, true)
    this.reveal(lineOf(this.view.state.doc, n).from)
  }
  /** the text selected, for a search to start from */
  selected(): string {
    const { from, to } = this.view.state.selection.main
    const s = this.view.state.sliceDoc(from, to)
    return s.includes('\n') ? '' : s
  }
  find(q: string): { from: number; to: number }[] {
    return findAll(this.view.state.doc, q)
  }
  destroy(): void {
    this.off.forEach((f) => f())
    this.view.destroy()
  }

  // ---- presses -----------------------------------------------------------------------------------
  private span(to: number, done: boolean): void {
    this.o.onPick({ from: Math.min(this.anchor, to), to: Math.max(this.anchor, to) }, done)
  }
  /** a press on a line's number: that line, dragged on to more, with Shift from the lines picked before */
  private fromNumber(n: number, e: MouseEvent): boolean {
    if (e.button !== 0) return false
    this.drop()
    if (!e.shiftKey || !this.anchor) this.anchor = n
    let at = n
    this.span(n, false)
    const move = (ev: MouseEvent) => {
      const v = this.view
      const h = v.lineBlockAtHeight(ev.clientY - v.documentTop)
      const to = v.state.doc.lineAt(h.from).number
      if (to === at) return
      at = to
      this.span(at, false)
      this.reveal(h.from)
    }
    const up = () => {
      stop()
      this.span(at, true)
    }
    const stop = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    this.off.push(stop)
    this.focus()
    return true
  }
  /** no text selected any more: the lines are picked by their numbers now */
  private drop(): void {
    const { main } = this.view.state.selection
    if (!main.empty) this.view.dispatch({ selection: { anchor: main.from } })
  }
  private fromText(): void {
    const { doc, selection } = this.view.state
    const { from, to, empty } = selection.main
    if (empty) return this.o.onPick(null, true)
    const a = doc.lineAt(from).number
    const last = doc.lineAt(to)
    // up to the very start of a line: nothing of that line is in it
    const b = last.from === to && last.number > a ? last.number - 1 : last.number
    this.anchor = selection.main.head === to ? a : b
    this.o.onPick({ from: a, to: b }, true)
  }
  /** Ctrl+C with lines picked by their numbers copies those lines; with nothing picked, nothing */
  private copy(e: ClipboardEvent, v: EditorView): boolean {
    if (!v.state.selection.main.empty) return false
    const { picked } = v.state.field(lookField)
    if (picked) e.clipboardData?.setData('text/plain', v.state.sliceDoc(lineOf(v.state.doc, picked.from).from, lineOf(v.state.doc, picked.to).to))
    return true
  }
}
