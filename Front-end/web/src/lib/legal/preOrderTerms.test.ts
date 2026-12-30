/**
 * The page and its evidential snapshot must say the same thing, and the clauses the
 * owner changed from the v1.0 document (2026-12-30) must not slip back.
 */
import fs from 'fs'
import path from 'path'
import { CURRENT_PREORDER_TERMS_VERSION } from './legalVersions'
import {
  PREORDER_KEY_POINTS, PREORDER_PLAIN_RULE, PREORDER_TERMS, PREORDER_TERMS_INTRO, PREORDER_TOKEN_PERCENT,
} from './preOrderTerms'

const REPO = path.join(process.cwd(), '..', '..')
const snapshot = fs.readFileSync(path.join(REPO, 'docs', 'legal', `preOrderTerms-${CURRENT_PREORDER_TERMS_VERSION}.md`), 'utf8')
const clause = (n: string) => PREORDER_TERMS.flatMap((s) => s.clauses).find((c) => c.n === n)!.text

it('matches the backend version', () => {
  const src = fs.readFileSync(path.join(REPO, 'Back-end', 'server', 'config', 'legalDocuments.js'), 'utf8')
  expect(src).toMatch(new RegExp(`preOrderTerms: Object\\.freeze\\(\\{[\\s\\S]*?version: '${CURRENT_PREORDER_TERMS_VERSION}'`))
})

it('every heading, clause, the rule and the key points are in the snapshot, word for word', () => {
  expect(snapshot).toContain(PREORDER_TERMS_INTRO)
  for (const s of PREORDER_TERMS) {
    expect(snapshot).toContain(`## ${s.heading}`)
    for (const c of s.clauses) expect(snapshot).toContain(`\n${c.n} ${c.text}\n`)
  }
  expect(snapshot).toContain(`\n${PREORDER_PLAIN_RULE}\n`)
  for (const p of PREORDER_KEY_POINTS) expect(snapshot).toContain(`\n- ${p}\n`)
})

it('bold markers are balanced, so no stray asterisk reaches a customer', () => {
  for (const t of [...PREORDER_TERMS.flatMap((s) => s.clauses.map((c) => c.text))]) {
    expect(t.split('**').length % 2).toBe(1)
    expect(t.replace(/\*\*/g, '')).not.toContain('*')
  }
})

it('keeps the owner-approved numbers in the terms and beside the pay button', () => {
  for (const n of ['5.4', '6.1', '9.3', '10.3']) expect(clause(n)).toContain('5 to 9 business days')
  expect(clause('6.1')).not.toMatch(/gateway/i)
  expect(clause('10.2')).toContain('7 days')
  expect(clause('12.1')).toContain('GSTIN')
  expect(clause('14.1')).toContain('No tick box')
  expect(clause('3.1')).toContain('No payment is taken before we approve')
  expect(PREORDER_KEY_POINTS.join(' ')).toMatch(/2 hours of paying the 50% advance.*within 7 days of delivery/)
})

it('the percentage is the one the server charges, in every place it is written', () => {
  const src = fs.readFileSync(path.join(REPO, 'Back-end', 'server', 'config', 'preOrder.js'), 'utf8')
  expect(Number(src.match(/TOKEN_PERCENT: (\d+)/)![1])).toBe(PREORDER_TOKEN_PERCENT)
  for (const t of [clause('5.1'), PREORDER_PLAIN_RULE]) expect(t).toContain(`${PREORDER_TOKEN_PERCENT}%`)
  expect(clause('5.3')).toContain(`remaining ${100 - PREORDER_TOKEN_PERCENT}%`)
})
