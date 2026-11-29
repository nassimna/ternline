import assert from 'node:assert/strict'
import test from 'node:test'

import { collectComponentClasses, inspectComponent, inspectStyles } from './check-design-system.mjs'

test('rejects native controls and direct primitive imports in feature code', () => {
  assert.equal(inspectComponent('const view = <select><option>Alpha</option></select>').length, 1)
  assert.equal(inspectComponent('import { Root } from "@radix-ui/react-select"').length, 1)
  assert.equal(inspectComponent('const view = <div role="tablist" />').length, 1)
  assert.ok(inspectComponent('const view = <Button className="bg-blue-500" />').length > 0)
  assert.equal(inspectComponent('const view = <Button className="bg-accent" />').length, 1)
  assert.equal(
    inspectComponent('const view = <Button className={selected ? "bg-accent" : ""} />').length,
    1
  )
  assert.equal(inspectComponent('window.confirm("Delete?")').length, 1)
  assert.equal(inspectComponent('const view = <Card asChild>{" "}<article /></Card>').length, 1)
})

test('allows owned primitives, shared composition, and ordinary semantic markup', () => {
  assert.deepEqual(inspectComponent('const view = <input />', 'ui/input.tsx', true), [])
  assert.deepEqual(
    inspectComponent('const view = <Card><Label>Name<Input /></Label><Button>Save</Button></Card>'),
    []
  )
  assert.deepEqual(
    inspectComponent('const view = <section><h2>Tools</h2><p>Ready</p></section>'),
    []
  )
})

test('rejects control appearance overrides and raw theme values', () => {
  assert.equal(
    inspectStyles('.new-feature button:hover { background: var(--aw-color-accent); }').length,
    1
  )
  assert.equal(
    inspectStyles('.surface-card.selected { border-radius: var(--aw-radius-md); }').length,
    1
  )
  assert.equal(inspectStyles('.panel { color: #123abc; border-radius: 7px; }').length, 2)
})

test('reports ordered CSS diagnostics at the start of each rule match', () => {
  const source = [
    '  button {\n',
    '  color: #123;\n',
    '  border-radius: 7px;\n',
    '}\n',
    '.panel { color: #456; }\r\n',
    'button:focus-visible {\r\n',
    '  outline: 2px solid Highlight !important;\r\n',
    '  color: #789;\r\n',
    '}\r\n',
    '\r\n',
    'input { font-weight: 700; }'
  ].join('')

  assert.deepEqual(inspectStyles(source), [
    'styles.css:1: color for button belongs in src/ui.',
    'styles.css:1: Define theme colors and radii in packages/design-tokens.',
    'styles.css:1: border-radius for button belongs in src/ui.',
    'styles.css:1: Define theme colors and radii in packages/design-tokens.',
    'styles.css:4: Define theme colors and radii in packages/design-tokens.',
    'styles.css:9: font-weight for input belongs in src/ui.'
  ])
})

test('allows layout, semantic tokens, and system-color accessibility overrides', () => {
  assert.deepEqual(inspectStyles('.surface-card { grid-template-columns: 1fr auto; }'), [])
  assert.deepEqual(inspectStyles('.panel { color: var(--aw-color-text-primary); }'), [])
  assert.deepEqual(
    inspectStyles('button:focus-visible { outline: 2px solid Highlight !important; }'),
    []
  )
})

test('checks new component classes while allowing their domain content styles', () => {
  const classes = collectComponentClasses(
    'const view = <Card asChild><article className={`new-card ${selected ? "selected" : ""}`} /></Card>'
  )
  assert.ok(classes.includes('new-card'))
  assert.equal(
    inspectStyles('.new-card:hover { background: var(--aw-color-accent); }', 'styles.css', classes)
      .length,
    1
  )
  assert.deepEqual(
    inspectStyles(
      '.new-card:hover .title { color: var(--aw-color-text-primary); }',
      'styles.css',
      classes
    ),
    []
  )
})
