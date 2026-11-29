import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import Database from 'better-sqlite3'
import { expect, it } from 'vitest'

import { logicalDatabaseDigest } from './logical-database-digest'

it('preserves the v1 logical digest for all SQLite storage classes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ternline-logical-digest-'))
  try {
    const path = join(directory, 'fixture.sqlite3')
    const database = new Database(path)
    try {
      database.exec(`
        CREATE TABLE fixture (nullable, empty_text, empty_blob, text, blob, small_int, big_int, real);
        INSERT INTO fixture VALUES (NULL, '', X'', 'مرحبا', X'00FF80', 42, -9223372036854775808, 1.25);
      `)
    } finally {
      database.close()
    }

    expect(logicalDatabaseDigest(path)).toBe(
      'e9faf2ba06060ebfe27fa90744c8bc2ee12b9623c19917b7934d51dc79199f95'
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
