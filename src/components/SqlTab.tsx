import { useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { quoteIdent } from '../sql/quote.ts'
import { useSession } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { ResultView } from './ResultView.tsx'

export function SqlTab(p: { table?: string }) {
  const { run } = useSession()
  const [text, setText] = useState(p.table ? `SELECT * FROM ${quoteIdent(p.table)} LIMIT 50` : '')
  const [response, setResponse] = useState<QueryResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const latest = useRef(0)

  async function submit(sql: string) {
    if (busyRef.current || sql.trim() === '') return
    busyRef.current = true
    setBusy(true)
    const ticket = ++latest.current
    try {
      const res = await run(sql)
      if (ticket === latest.current) setResponse(res)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const explain = () => {
    const body = text.replace(/[\s;]+$/, '')
    if (body.trim() !== '') void submit(`EXPLAIN ${body}`)
  }

  return (
    <div className="sql-tab">
      <textarea
        className="sql-editor"
        rows={10}
        spellCheck={false}
        aria-label="SQL"
        style={{ width: '100%', fontFamily: 'var(--mono)' }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            void submit(text)
          }
        }}
      />
      <div className="browse-bar">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void submit(text)}>Run</button>
        <button type="button" disabled={busy} onClick={explain}>Explain</button>
      </div>
      {response && <ResultView response={response} />}
    </div>
  )
}
