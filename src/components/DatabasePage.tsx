import { useEffect, useState } from 'react'
import { countAll } from '../sql/build.ts'
import { createdLocal, formatBytes, parseDatabaseStatus } from '../sql/databases.ts'
import type { DatabaseStatus } from '../sql/databases.ts'
import { parseDescribe, parseIndexes, primaryKey } from '../sql/schema.ts'
import { quoteIdent, quoteString } from '../sql/quote.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { TableFrame, Td, Th } from './DataTable.tsx'
import { Button, Message, SqlPreview, cardClass } from './ui.tsx'

interface TableMeta {
  name: string
  rows: string
  columns: number
  indexes: number
  primary: string
}

export function DatabasePage(p: { name: string }) {
  const { run, schemaVersion, database, inTransaction, switchDatabase } = useSession()
  const [create, setCreate] = useState<string | null>(null)
  const [status, setStatus] = useState<DatabaseStatus | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [meta, setMeta] = useState<TableMeta[] | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const current = database !== null && database.toLowerCase() === p.name.toLowerCase()

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const created = await run(`SHOW CREATE DATABASE ${quoteIdent(p.name)}`)
      const st = await run(`SHOW DATABASE STATUS LIKE ${quoteString(p.name)}`)
      if (cancelled) return
      const c = created.results[0]
      setCreate(c?.kind === 'rows' ? String(c.rows[0]?.[c.columns.indexOf('Create Database')] ?? '') : null)
      const s = st.results[0]
      setStatus(s?.kind === 'rows' ? (parseDatabaseStatus(s).find((d) => d.name.toLowerCase() === p.name.toLowerCase()) ?? null) : null)
      setMessage(failureText(created) ?? failureText(st))
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [run, p.name, schemaVersion])

  useEffect(() => {
    if (!current) return
    let cancelled = false
    ;(async () => {
      const shown = await run('SHOW TABLES')
      const first = shown.results[0]
      const names = first?.kind === 'rows' ? first.rows.map((r) => String(r[0])) : []
      const counted = names.length > 0 ? await run(countAll(names)) : null
      const out: TableMeta[] = []
      for (const [i, name] of names.entries()) {
        if (cancelled) return
        const d = (await run(`DESCRIBE ${quoteIdent(name)}`)).results[0]
        if (cancelled) return
        const x = (await run(`SHOW INDEX FROM ${quoteIdent(name)}`)).results[0]
        const c = counted?.results[i]
        const indexes = x?.kind === 'rows' ? parseIndexes(x) : []
        out.push({
          name,
          rows: c?.kind === 'rows' ? String(c.rows[0]?.[0] ?? '') : '',
          columns: d?.kind === 'rows' ? parseDescribe(d).length : 0,
          indexes: indexes.length,
          primary: primaryKey(indexes).join(', '),
        })
      }
      if (!cancelled) setMeta(out)
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [run, current, schemaVersion])

  return (
    <div className="flex flex-col gap-4">
      {message && <Message tone="error" role="alert">{message}</Message>}
      {create !== null && <SqlPreview>{create}</SqlPreview>}
      {status && (
        <dl className={`${cardClass} grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm sm:max-w-md [&_dt]:text-muted`}>
          <dt>Tables</dt>
          <dd>{status.tables}</dd>
          <dt>Size</dt>
          <dd><span title={`${status.totalLength} bytes`}>{formatBytes(status.totalLength)}</span></dd>
          <dt>Created</dt>
          <dd>{createdLocal(status.created)}</dd>
          <dt>Format</dt>
          <dd>{status.format}</dd>
        </dl>
      )}
      {current ? (
        meta && (
          <TableFrame>
            <thead>
              <tr>
                <Th>Table</Th>
                <Th numeric>Rows</Th>
                <Th numeric>Columns</Th>
                <Th numeric>Indexes</Th>
                <Th>Primary key</Th>
              </tr>
            </thead>
            <tbody>
              {meta.map((t) => (
                <tr key={t.name}>
                  <Td>{t.name}</Td>
                  <Td numeric>{t.rows}</Td>
                  <Td numeric>{t.columns}</Td>
                  <Td numeric>{t.indexes}</Td>
                  <Td>{t.primary}</Td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
        )
      ) : (
        <div className="flex flex-col items-start gap-2">
          <Button
            disabled={inTransaction}
            onClick={() => {
              setSwitchError(null)
              void switchDatabase(p.name).then((f) =>
                setSwitchError(f ? `ERROR ${f.code} (${f.sqlState}): ${f.message}` : null),
              ).catch((e: unknown) => setSwitchError(e instanceof Error ? e.message : 'Could not switch database'))
            }}
          >
            Switch to this database
          </Button>
          {inTransaction && <Message tone="note">Commit or roll back to switch database.</Message>}
          {switchError && (
            <Message tone="error" role="alert">{switchError}</Message>
          )}
        </div>
      )}
    </div>
  )
}
