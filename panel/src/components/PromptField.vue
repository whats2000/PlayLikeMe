<script setup lang="ts">
// The composer's prompt field (the demo's Cmp), on Tiptap: the author's words with each mark as one
// chip, an atom the caret never enters. The stores hold the words as plain text (each chip its
// token @<word>N, each line break \n) and keep the one history of words and marks together, so
// the field is a view of `agent.text`: an edit here goes to the marks' edit (a chip gone takes its
// mark), and what the stores then hold is shown back. Tiptap's own history is not loaded.
import { Extension, Node, type Editor as TEditor } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import HardBreak from '@tiptap/extension-hard-break'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import { Placeholder } from '@tiptap/extensions'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { nextTick, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { lineEnd } from '../domain/markText'
import { CHIP, plainAt, plainOf, posAt, pressForBrowser, toContent } from '../domain/promptDoc'
import { useAgent } from '../stores/agent'
import { useInbox } from '../stores/inbox'
import { useMarks } from '../stores/marks'

const emit = defineEmits<{
  /** the pointer is on chip n (its card shows) */
  chipIn: [el: HTMLElement, n: number]
  chipOut: []
}>()
const { t } = useI18n()
const agent = useAgent()
const marks = useMarks()
const inbox = useInbox()
/** the blank field asks for what it is for: a request, or why a draft goes back */
const blankSays = () => (inbox.returning ? t('ver.whyPh') : t('ag.placeholder'))

/** a mark in the prompt: one atom, its token as its words, draggable */
const Chip = Node.create({
  name: CHIP,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  draggable: true,
  addAttributes() {
    return { n: { default: 0 }, tok: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'span[data-chip]', getAttrs: (el) => ({ n: Number((el as HTMLElement).dataset.n), tok: (el as HTMLElement).textContent ?? '' }) }]
  },
  renderHTML({ node }) {
    return ['span', { class: 'ag-chip', 'data-chip': '', 'data-n': String(node.attrs.n), contenteditable: 'false', draggable: 'true' }, String(node.attrs.tok)]
  },
  renderText({ node }) {
    return String(node.attrs.tok)
  },
})

/** what the field shows: the stores' text when it last matched */
let shown = agent.text
/** the chips shown, by number: a new one pops in */
let had = new Set<number>()

/** the field's keys: Enter is a line break, a chip beside the caret goes whole with Backspace or
 * Delete, and Ctrl+Z / Ctrl+Y are the stores' history (words and marks together) */
const Keys = Extension.create({
  name: 'promptKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    const beside = (back: boolean) => (): boolean => {
      const { state } = this.editor
      const sel = state.selection
      if (!sel.empty) return false
      const n = back ? sel.$from.nodeBefore : sel.$from.nodeAfter
      if (n?.type.name !== CHIP) return false
      const at = sel.from
      this.editor.view.dispatch(state.tr.delete(back ? at - 1 : at, back ? at : at + 1))
      return true
    }
    const step = (redo: boolean) => (): boolean => {
      const c = redo ? marks.redo() : marks.undo()
      if (c !== null) show(agent.text, c)
      return true
    }
    return {
      Enter: () => this.editor.commands.setHardBreak(),
      Backspace: beside(true),
      Delete: beside(false),
      'Mod-z': step(false),
      'Mod-y': step(true),
      'Mod-Shift-z': step(true),
    }
  },
})

const editor = useEditor({
  content: toContent(agent.text),
  extensions: [
    Document.extend({ content: 'paragraph' }),
    Paragraph,
    Text,
    // Enter is the field's own line break; Ctrl+Enter sends (the composer's key)
    HardBreak.extend({ addKeyboardShortcuts: () => ({}) }),
    Placeholder.configure({ placeholder: blankSays }),
    Chip,
    Keys,
  ],
  editorProps: {
    attributes: () => ({ class: 'ag-field', role: 'textbox', 'aria-multiline': 'true', 'aria-label': t('ag.textAria'), spellcheck: 'false', 'data-field': '' }),
    // paste is plain text (a token in it is no mark: the marks' edit says so)
    handlePaste(view, e) {
      const s = e.clipboardData?.getData('text/plain') ?? ''
      const schema = view.state.schema
      const nodes: PMNode[] = []
      s.replace(/\r\n?/g, '\n')
        .split('\n')
        .forEach((part, i) => {
          if (i > 0) nodes.push(schema.nodes.hardBreak.create())
          if (part) nodes.push(schema.text(part))
        })
      view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(nodes), 0, 0)).scrollIntoView())
      return true
    },
    // a chip dropped: the stores move its token (it stands apart from the words there)
    handleDrop(view, e, slice, moved) {
      drop()
      const c = slice.content.childCount === 1 ? slice.content.firstChild : null
      if (!moved || c?.type.name !== CHIP) return false
      e.preventDefault()
      const at = view.posAtCoords({ left: e.clientX, top: e.clientY })
      if (!at) return true
      const caret = marks.moveTo(Number(c.attrs.n), plainAt(view.state.doc, at.pos))
      show(agent.text, caret, Number(c.attrs.n))
      return true
    },
    handleDOMEvents: {
      // a press on a chip or on the field's resize handle is the browser's: ProseMirror would take
      // it for a selection and cancel it, and neither would drag (the demo's plain field drags both)
      mousedown(view, e) {
        return e.button === 0 && pressForBrowser(e.target as globalThis.Node | null, view.dom.getBoundingClientRect(), e.clientX, e.clientY)
      },
      // a click on a chip goes to its mark; the caret stays beside it (after it)
      click(view, e) {
        const c = chipOf(e.target)
        if (!c || dragged) return false
        e.preventDefault()
        const at = view.posAtDOM(c, 0)
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(at + 1, view.state.doc.content.size - 1))))
        emit('chipOut')
        void marks.goTo(Number(c.dataset.n), undefined, true)
        return true
      },
      // the field's history is the stores': the browser's own never runs
      beforeinput(_view, e) {
        const k = (e as InputEvent).inputType
        if (k !== 'historyUndo' && k !== 'historyRedo') return false
        e.preventDefault()
        const c = k === 'historyRedo' ? marks.redo() : marks.undo()
        if (c !== null) show(agent.text, c)
        return true
      },
      mouseover(_view, e) {
        const c = chipOf(e.target)
        if (c && !dragged) emit('chipIn', c, Number(c.dataset.n))
        return false
      },
      mouseout(_view, e) {
        const c = chipOf(e.target)
        if (c && !(e.relatedTarget instanceof globalThis.Node && c.contains(e.relatedTarget))) emit('chipOut')
        return false
      },
      dragstart(_view, e) {
        const c = chipOf(e.target)
        if (!c) return false
        dragged = c
        c.classList.add('dragging')
        emit('chipOut')
        return false
      },
      dragover(view) {
        if (dragged) view.dom.classList.add('dropping')
        return false
      },
      dragleave(view, e) {
        if (!(e.relatedTarget instanceof globalThis.Node && view.dom.contains(e.relatedTarget))) view.dom.classList.remove('dropping')
        return false
      },
      dragend() {
        drop()
        return false
      },
      compositionend() {
        // the words land once the IME is done
        setTimeout(pull)
        return false
      },
    },
  },
  onCreate({ editor: ed }) {
    // the words may have changed while the field was being made
    shown = plainOf(ed.state.doc)
    if (agent.text !== shown) show(agent.text)
    else paint()
  },
  onUpdate({ editor: ed, transaction }) {
    if (!transaction.docChanged || ed.view.composing) return
    pull()
  },
})

let dragged: HTMLElement | null = null
function drop(): void {
  dragged?.classList.remove('dragging')
  dragged = null
  editor.value?.view.dom.classList.remove('dropping')
}
const chipOf = (x: EventTarget | null): HTMLElement | null => (x instanceof Element ? x.closest<HTMLElement>('.ag-chip') : null)

/** the field's edit, made whole by the stores (a chip gone takes its mark, the marks after count
 * down); what they hold is shown back when it differs */
function pull(): void {
  const ed = editor.value
  if (!ed || ed.view.composing) return
  const plain = plainOf(ed.state.doc)
  if (plain === shown) return
  const r = marks.edit(plain, plainAt(ed.state.doc, ed.state.selection.head))
  shown = r.text
  if (r.text !== plain) show(r.text, r.caret)
  else paint()
}

/** the stores' text shown, the caret at `caret` (a text offset) when given; `pop`: the chip that
 * just landed */
function show(text: string, caret?: number, pop?: number): void {
  const ed = editor.value
  if (!ed) return
  if (plainOf(ed.state.doc) !== text) ed.commands.setContent(toContent(text), { emitUpdate: false })
  shown = text
  if (caret !== undefined) {
    const p = posAt(ed.state.doc, caret)
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, p)).scrollIntoView())
  }
  paint(pop)
}

/** each chip's state: hot (its mark lit on the page), anchored (the composer is beside it), new */
function paint(pop?: number): void {
  const ed = editor.value
  if (!ed) return
  const chips = [...ed.view.dom.querySelectorAll<HTMLElement>('.ag-chip')]
  const now = new Set(chips.map((c) => Number(c.dataset.n)))
  // a chip more than before is the mark just made
  const grew = now.size > had.size
  for (const c of chips) {
    const n = Number(c.dataset.n)
    c.classList.toggle('hot', marks.hovered === n)
    c.classList.toggle('anchored', agent.beside === n)
    const m = marks.marks.find((x) => x.n === n)
    const name = m && 'name' in m.target ? m.target.name : ''
    c.setAttribute('aria-label', [c.textContent ?? '', name, m?.text ? `· ${m.text}` : ''].filter(Boolean).join(' '))
    if (n === pop || (grew && !had.has(n))) {
      c.classList.remove('new')
      void c.offsetWidth
      c.classList.add('new')
    }
  }
  had = now
}

// the stores changed the words (a mark made or taken away on the page, the history, a send)
watch(
  () => agent.text,
  (text) => {
    if (text !== shown) show(text)
  },
)
watch(
  () => [marks.hovered, agent.beside] as const,
  () => paint(),
)
// the chips' word follows the panel's language (the placeholder too)
watch(
  blankSays,
  () => editor.value?.view.dispatch(editor.value.state.tr),
)

/** the field is in the page (Tiptap makes it once mounted) */
async function ready(): Promise<TEditor | null> {
  for (let i = 0; i < 5 && !editor.value?.view.dom.isConnected; i++) await nextTick()
  return editor.value ?? null
}
/** the caret at a text offset, the focus in the field */
async function caretTo(off: number): Promise<void> {
  const ed = await ready()
  if (!ed) return
  show(agent.text, off)
  ed.view.focus()
}
/** the caret at the end of mark n's line (its chip and description), else at the end */
async function caretAtLine(n: number | null): Promise<void> {
  await caretTo(n === null ? agent.text.length : lineEnd(agent.text, n))
}
async function focus(): Promise<void> {
  ;(await ready())?.view.focus()
}
// The field grows with its words (CSS: 80 px to 40vh, then it scrolls inside). Its handle sets a
// height: that becomes the least it shrinks to, and it still grows past it.
let sized: ResizeObserver | undefined
function held(): void {
  const el = editor.value?.view.dom
  if (!el?.style.height) return
  el.style.minHeight = el.style.height
  el.style.height = ''
}
watch(editor, (ed) => {
  sized?.disconnect()
  if (!ed || typeof ResizeObserver === 'undefined') return
  sized = new ResizeObserver(held)
  sized.observe(ed.view.dom)
})
onBeforeUnmount(() => {
  sized?.disconnect()
  editor.value?.destroy()
})

defineExpose({
  /** the field's element (the box watches its size) */
  dom: (): HTMLElement | null => editor.value?.view.dom ?? null,
  focus,
  caretTo,
  caretAtLine,
  editor: (): TEditor | undefined => editor.value,
})
</script>

<template>
  <EditorContent :editor="editor" class="ag-fieldbox" />
</template>
