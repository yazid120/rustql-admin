import { describe, expect, it } from 'vitest'
import {
  accountSql,
  alterPassword,
  createUser,
  dropUser,
  grantChanges,
  levelSql,
  parseGrants,
  privsFor,
  renameUser,
  showGrants,
  summarize,
  validUser,
} from './users.ts'

const ana = { user: 'ana', host: '%' }
const db = { kind: 'database', db: 'shop' } as const

describe('builders', () => {
  it('quotes accounts and levels', () => {
    expect(accountSql({ user: "o'neil", host: 'localhost' })).toBe("'o''neil'@'localhost'")
    expect(levelSql({ kind: 'global' })).toBe('*.*')
    expect(levelSql(db)).toBe('`shop`.*')
    expect(levelSql({ kind: 'table', db: 'shop', table: 'or`ders' })).toBe('`shop`.`or``ders`')
  })
  it('builds statements', () => {
    expect(createUser(ana, "it's")).toBe("CREATE USER 'ana'@'%' IDENTIFIED BY 'it''s'")
    expect(createUser(ana, 'pw', { mask: true })).toBe("CREATE USER 'ana'@'%' IDENTIFIED BY '•••'")
    expect(createUser(ana, '')).toBe("CREATE USER 'ana'@'%' IDENTIFIED BY ''")
    expect(alterPassword(ana, 'x', { mask: true })).toBe("ALTER USER 'ana'@'%' IDENTIFIED BY '•••'")
    expect(alterPassword(ana, 'x')).toBe("ALTER USER 'ana'@'%' IDENTIFIED BY 'x'")
    expect(dropUser(ana)).toBe("DROP USER 'ana'@'%'")
    expect(showGrants(ana)).toBe("SHOW GRANTS FOR 'ana'@'%'")
    expect(renameUser(ana, { user: 'bo', host: 'localhost' })).toBe(
      "RENAME USER 'ana'@'%' TO 'bo'@'localhost'",
    )
  })
  it('validates users', () => {
    expect(validUser('')).toBe(false)
    expect(validUser('a'.repeat(32))).toBe(true)
    expect(validUser('a'.repeat(33))).toBe(false)
  })
  it('lists privileges per level', () => {
    expect(privsFor({ kind: 'global' })).toEqual([
      'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX',
      'CREATE USER', 'RELOAD', 'SUPER',
    ])
    expect(privsFor(db)).toHaveLength(8)
  })
})

describe('parseGrants', () => {
  it('parses the fixed format', () => {
    expect(
      parseGrants([
        'GRANT USAGE ON *.* TO `ana`@`%`',
        'GRANT SELECT, INSERT ON `shop`.* TO `ana`@`%` WITH GRANT OPTION',
        'GRANT ALL PRIVILEGES ON `shop`.`orders` TO `ana`@`%`',
        'GRANT PROXY ON whatever',
      ]),
    ).toEqual({
      grants: [
        { level: { kind: 'global' }, privs: [], grantOption: false },
        { level: { kind: 'database', db: 'shop' }, privs: ['SELECT', 'INSERT'], grantOption: true },
        {
          level: { kind: 'table', db: 'shop', table: 'orders' },
          privs: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX'],
          grantOption: false,
        },
      ],
      unknown: ['GRANT PROXY ON whatever'],
    })
    expect(
      parseGrants(['GRANT ALL PRIVILEGES ON *.* TO `root`@`%` WITH GRANT OPTION']).grants[0].privs,
    ).toEqual(privsFor({ kind: 'global' }))
  })
  it('handles odd names', () => {
    const r = parseGrants([
      'GRANT USAGE ON *.* TO `x@y`@`%`',
      'GRANT SELECT, CREATE USER ON *.* TO `a``b`@`%`',
      'GRANT DELETE ON `my.db`.`t @ x``y` TO `a b`@`localhost`',
    ])
    expect(r.unknown).toEqual([])
    expect(r.grants).toEqual([
      { level: { kind: 'global' }, privs: [], grantOption: false },
      { level: { kind: 'global' }, privs: ['SELECT', 'CREATE USER'], grantOption: false },
      { level: { kind: 'table', db: 'my.db', table: 't @ x`y' }, privs: ['DELETE'], grantOption: false },
    ])
  })
  it('sends garbage to unknown', () => {
    const bad = ['GRANT SELECT ON `a`.`b`.`c` TO `u`@`%`', 'GRANT FOO ON *.* TO `u`@`%`', 'nope']
    expect(parseGrants(bad)).toEqual({ grants: [], unknown: bad })
  })
})

describe('summarize', () => {
  it('summarizes', () => {
    expect(
      summarize(parseGrants(['GRANT USAGE ON *.* TO `a`@`%`', 'GRANT SELECT ON `shop`.* TO `a`@`%`']).grants),
    ).toBe('shop.*')
    expect(summarize([{ level: { kind: 'global' }, privs: [], grantOption: false }])).toBe('none')
    expect(
      summarize(
        parseGrants([
          'GRANT SELECT ON *.* TO `a`@`%`',
          'GRANT SELECT ON `shop`.`t` TO `a`@`%`',
        ]).grants,
      ),
    ).toBe('global, shop.t')
  })
})

describe('grantChanges', () => {
  it('diffs', () => {
    expect(
      grantChanges(ana, db, { privs: ['SELECT', 'INSERT'], grantOption: false }, { privs: ['SELECT', 'DELETE'], grantOption: true }),
    ).toEqual(["REVOKE INSERT ON `shop`.* FROM 'ana'@'%'", "GRANT DELETE ON `shop`.* TO 'ana'@'%' WITH GRANT OPTION"])
    expect(grantChanges(ana, db, { privs: [], grantOption: false }, { privs: [], grantOption: true })).toEqual([
      "GRANT USAGE ON `shop`.* TO 'ana'@'%' WITH GRANT OPTION",
    ])
    expect(
      grantChanges(ana, db, { privs: ['SELECT'], grantOption: true }, { privs: ['SELECT'], grantOption: false }),
    ).toEqual(["REVOKE GRANT OPTION ON `shop`.* FROM 'ana'@'%'"])
    expect(
      grantChanges(ana, db, { privs: ['SELECT'], grantOption: false }, { privs: ['SELECT'], grantOption: false }),
    ).toEqual([])
    expect(
      grantChanges(ana, db, { privs: ['SELECT', 'DROP'], grantOption: true }, { privs: [], grantOption: false }),
    ).toEqual(["REVOKE SELECT, DROP, GRANT OPTION ON `shop`.* FROM 'ana'@'%'"])
  })
})
