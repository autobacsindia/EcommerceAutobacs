import { render, screen } from '@testing-library/react'
import PreOrderTermsPage, { generateMetadata } from './page'

jest.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND') },
  usePathname: () => '/pre-order-terms',
}))

const answer = (flags: Record<string, boolean> | null) => {
  global.fetch = jest.fn(async () => ({ ok: flags !== null, json: async () => ({ flags }) })) as unknown as typeof fetch
}

it('is a 404 while pre-orders are off, and when the switch cannot be read', async () => {
  answer({ 'advance-booking': false })
  await expect(PreOrderTermsPage()).rejects.toThrow('NOT_FOUND')
  await expect(generateMetadata()).rejects.toThrow('NOT_FOUND')
  answer(null)
  await expect(PreOrderTermsPage()).rejects.toThrow('NOT_FOUND')
  global.fetch = jest.fn(async () => { throw new Error('down') }) as unknown as typeof fetch
  await expect(PreOrderTermsPage()).rejects.toThrow('NOT_FOUND')
})

it('shows the terms when switched on', async () => {
  answer({ 'advance-booking': true })
  render(await PreOrderTermsPage())
  expect(screen.getByRole('heading', { level: 1, name: /pre-order terms/i })).toBeInTheDocument()
  expect(screen.getByText('5. Token Amount — Non-Refundable')).toBeInTheDocument()
  expect(screen.getByText(/40% \(forty per cent\) of the order value/)).toBeInTheDocument()
  expect(screen.getByText(/Version 1\.0/)).toBeInTheDocument()
})
