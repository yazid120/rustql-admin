import { describe, expect, it } from 'vitest'
import type { Column } from './schema.ts'
import { cellToField, pkLiterals, toLiteral, ValidationError } from './values.ts'

const col = (name: string, kind: Column['kind'], extra: Partial<Column> = {}): Column => ({
  name, type: kind, kind, maxLength: null, nullable: true, key: '', default: null, autoIncrement: false, ...extra,
})
const t = (text: string) => ({ null: false as const, text })

describe('toLiteral', () => {
  it('int', () => {
    expect(toLiteral(col('age', 'int'), t('42'))).toBe('42')
    expect(toLiteral(col('age', 'int'), t('-7'))).toBe('-7')
    for (const bad of ['4.2', 'abc']) {
      expect(() => toLiteral(col('age', 'int'), t(bad))).toThrow(new ValidationError('age must be a whole number'))
    }
  })
  it('double', () => {
    for (const ok of ['1.5', '-.5', '1e3']) expect(toLiteral(col('price', 'double'), t(ok))).toBe(ok)
    expect(() => toLiteral(col('price', 'double'), t('x'))).toThrow('price must be a number')
  })
  it('bool', () => {
    expect(toLiteral(col('f', 'bool'), t('1'))).toBe('1')
    expect(toLiteral(col('f', 'bool'), t('0'))).toBe('0')
  })
  it('varchar length counts code points', () => {
    const c = col('code', 'varchar', { maxLength: 3 })
    expect(() => toLiteral(c, t('abcd'))).toThrow('code is longer than 3 characters')
    expect(toLiteral(c, t('😀😀😀'))).toBe("'😀😀😀'")
  })
  it('quotes text and dates', () => {
    expect(toLiteral(col('n', 'text'), t("it's"))).toBe("'it''s'")
    expect(toLiteral(col('on', 'date'), t('2026-12-29'))).toBe("'2026-12-29'")
    expect(() => toLiteral(col('on', 'date'), t('29/12/2026'))).toThrow('on must be a date')
  })
  it('datetime', () => {
    const c = col('at', 'datetime')
    expect(toLiteral(c, t('2026-12-29T10:11'))).toBe("'2026-12-29 10:11:00'")
    expect(toLiteral(c, t('2026-12-29 10:11:12'))).toBe("'2026-12-29 10:11:12'")
    expect(() => toLiteral(c, t('tomorrow'))).toThrow('at must be a date and time')
  })
  it('NULL', () => {
    expect(toLiteral(col('x', 'text'), { null: true })).toBe('NULL')
    expect(() => toLiteral(col('name', 'text', { nullable: false }), { null: true })).toThrow('name cannot be NULL')
  })
})

describe('cellToField', () => {
  it('converts cells to form fields', () => {
    expect(cellToField(col('x', 'text'), null)).toEqual({ null: true })
    expect(cellToField(col('x', 'datetime'), '2026-12-29 10:11:12')).toEqual(t('2026-12-29T10:11:12'))
    expect(cellToField(col('x', 'bool'), 1)).toEqual(t('1'))
    expect(cellToField(col('x', 'bool'), '1')).toEqual(t('1'))
    expect(cellToField(col('x', 'bool'), '0')).toEqual(t('0'))
    expect(cellToField(col('x', 'int'), '9007199254740993')).toEqual(t('9007199254740993'))
  })
})

describe('bool beyond 0 and 1', () => {
  it('keeps the raw text of an out-of-range value', () => {
    expect(cellToField(col('x', 'bool'), 2)).toEqual(t('2'))
    expect(cellToField(col('x', 'bool'), '-1')).toEqual(t('-1'))
    expect(() => toLiteral(col('x', 'bool'), cellToField(col('x', 'bool'), 2))).toThrow(ValidationError)
  })

  it('pkLiterals uses the raw integer for a bool key', () => {
    const cols = [col('flag', 'bool', { nullable: false }), col('n', 'int')]
    expect(pkLiterals(cols, [2, 5], ['flag'])).toEqual({ flag: '2' })
    expect(pkLiterals(cols, ['-1', 5], ['flag'])).toEqual({ flag: '-1' })
    expect(pkLiterals(cols, [1, 5], ['flag'])).toEqual({ flag: '1' })
  })
})
