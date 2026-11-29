import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseClaudeNotice, parseCodexNotice, readClaudeHookInput } from './hook-notice'

await test('Codex hook keeps only bounded notification fields', () => {
  const notice = parseCodexNotice(
    JSON.stringify({
      type: ' agent-turn-complete\n',
      'last-assistant-message': ' done\twith\ncontrol ',
      'input-messages': ['private prompt']
    })
  )
  assert.deepEqual(notice, { title: 'agent-turn-complete', body: 'donewithcontrol' })
  assert.deepEqual(parseCodexNotice('{"last_assistant_message":"ok"}'), {
    title: 'Codex',
    body: 'ok'
  })
})

await test('Claude hook accepts bounded stdin and does not forward transcript fields', async () => {
  const input = async function* () {
    yield Promise.resolve(Buffer.from('{"notification_type":"permission_prompt",'))
    yield Promise.resolve(Buffer.from('"message":"approve","transcript_path":"/private"}'))
  }
  assert.deepEqual(parseClaudeNotice(await readClaudeHookInput(input())), {
    title: 'permission_prompt',
    body: 'approve'
  })
})

await test('Codex hook trims leading whitespace exposed by removing a control character', () => {
  const notice = parseCodexNotice(
    JSON.stringify({ 'last-assistant-message': '\u0007 Build complete' })
  )
  assert.equal(notice.body, 'Build complete')
})

await test('Claude hook trims leading whitespace before clipping the title by code point', () => {
  const title = '🚀'.repeat(256)
  const notice = parseClaudeNotice(JSON.stringify({ title: `\u0007${' '.repeat(256)}${title}!` }))
  assert.equal(notice.title, title)
})

await test('Codex hook trims trailing whitespace after clipping the body', () => {
  const prefix = 'a'.repeat(4095)
  const notice = parseCodexNotice(JSON.stringify({ 'last-assistant-message': `${prefix} extra` }))
  assert.equal(notice.body, prefix)
})

await test('Codex hook clips the body by code point after skipping controls', () => {
  const prefix = 'a'.repeat(4094)
  const notice = parseCodexNotice(
    JSON.stringify({ 'last-assistant-message': `${prefix}\t😀\u0085🚀\u007fextra` })
  )
  assert.equal(notice.body, `${prefix}😀🚀`)
})

await test('Claude hook trims trailing whitespace after clipping the title', () => {
  const prefix = 'a'.repeat(255)
  const notice = parseClaudeNotice(JSON.stringify({ title: `${prefix} extra` }))
  assert.equal(notice.title, prefix)
})

await test('hook payloads reject malformed or oversized input', async () => {
  assert.throws(() => parseCodexNotice('{'))
  assert.throws(() => parseCodexNotice('x'.repeat(64 * 1024 + 1)))
  const input = async function* () {
    yield Promise.resolve(Buffer.alloc(64 * 1024))
    yield Promise.resolve(Buffer.from('x'))
  }
  await assert.rejects(() => readClaudeHookInput(input()))
})
