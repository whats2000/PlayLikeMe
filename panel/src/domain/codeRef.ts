// Lines of a scenario's own code as a mark names them: which version's file, and from which line to
// which (counted from 1, both ends included). A later version may have other lines there.
export interface CodeLines {
  /** the version the file is read from: `v3`, `live` or `draft/2` */
  ref: string
  /** its path in the scenario's folder: `nodes/next_move.py` */
  file: string
  from: number
  to: number
}

export const codeMark = (x: CodeLines): string => `code:${x.ref}:${x.file}:${x.from}-${x.to}`

export function codeLines(mark: string): CodeLines | null {
  const m = /^code:([^:]+):(.+):(\d+)-(\d+)$/.exec(mark)
  return m ? { ref: m[1], file: m[2], from: Number(m[3]), to: Number(m[4]) } : null
}

/** the file's own name, without its folder */
export const baseName = (path: string): string => path.split('/').pop() || path

/** `next_move.py 12–40`: the lines as the author reads them */
export const linesName = (x: Pick<CodeLines, 'file' | 'from' | 'to'>): string =>
  `${baseName(x.file)} ${x.from === x.to ? x.from : `${x.from}–${x.to}`}`
