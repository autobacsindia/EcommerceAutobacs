/**
 * /model has no page of its own (only /model/<slug> does), so the bare path
 * permanently redirects to the vehicles index. Structural test, same approach
 * as legalLinks.test.ts: next.config redirects are not executed in jest.
 */
import fs from 'fs'
import path from 'path'

const APP_DIR = path.join(process.cwd(), 'src', 'app')
const config = fs.readFileSync(path.join(process.cwd(), 'next.config.ts'), 'utf8')

describe('/model → /vehicles redirect', () => {
  it('permanently redirects the bare /model to /vehicles', () => {
    expect(config).toMatch(
      /source:\s*'\/model',\s*destination:\s*'\/vehicles',\s*permanent:\s*true/
    )
  })

  it('does not shadow a real /model page or the /model/<slug> vehicle pages', () => {
    expect(fs.existsSync(path.join(APP_DIR, 'model', 'page.tsx'))).toBe(false)
    expect(fs.existsSync(path.join(APP_DIR, 'model', '[slug]', 'page.tsx'))).toBe(true)
    // No config rule may catch /model/<anything>: those are live pages.
    expect(config).not.toMatch(/source:\s*'\/model\/:/)
  })

  it('the destination is a real page, so the redirect cannot 404 or loop', () => {
    expect(fs.existsSync(path.join(APP_DIR, 'vehicles', '(index)', 'page.tsx'))).toBe(true)
    expect(config).not.toMatch(/source:\s*'\/vehicles'/)
  })
})
