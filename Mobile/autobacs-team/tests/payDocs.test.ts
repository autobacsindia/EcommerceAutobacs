/**
 * Pay papers: payslip / yearly salary statement PDFs reach the share sheet,
 * and the statement is asked for on my OWN route (no employee id is ever sent).
 */
import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { createHrApi } from '../src/api/hr';
import type { Http } from '../src/api/http';
import { fyRange, fyShort, statementFileName } from '../src/lib/payDocs';
import { sharePdf, SHARE_UNAVAILABLE } from '../src/lib/sharePdf';

jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));

function make(reply: unknown = {}) {
  const gets: string[] = [];
  const downloads: { url: string; headers: Record<string, string>; fileName: string }[] = [];
  const http = {
    get: async (path: string) => { gets.push(path); return reply; },
    authHeader: async () => ({ Authorization: 'Bearer t' }),
  } as unknown as Http;
  const api = createHrApi({
    http, isWeb: false, readFile: async () => new Uint8Array(), baseUrl: 'https://x/api/v1',
    downloadPdf: async (url, headers, fileName) => { downloads.push({ url, headers, fileName }); return `file:///cache/${fileName}`; },
  });
  return { api, gets, downloads };
}

describe('financial year labels (April → March)', () => {
  test('range and short label', () => {
    expect(fyShort('2025-26')).toBe('FY 2025-26');
    expect(fyRange('2025-26')).toBe('April 2025 – March 2026');
    expect(fyRange('2099-00')).toBe('April 2099 – March 2100');
    expect(fyRange('junk')).toBe('junk');
  });
  test('file name is safe whatever is passed', () => {
    expect(statementFileName('2025-26')).toBe('Salary-statement-FY2025-26.pdf');
    expect(statementFileName('../2025-26')).toBe('Salary-statement-FY2025-26.pdf');
  });
});

describe('statement API', () => {
  test('years come from my own route; missing list reads as empty', async () => {
    const a = make({ years: ['2026-27', '2025-26'] });
    expect(await a.api.salaryStatementYears()).toEqual(['2026-27', '2025-26']);
    expect(a.gets).toEqual(['/hr/me/salary-statement']);
    expect(await make({}).api.salaryStatementYears()).toEqual([]);
  });
  test('PDF downloads from /hr/me with my login, year URL-encoded', async () => {
    const a = make();
    expect(await a.api.salaryStatementPdf('2025-26')).toBe('file:///cache/Salary-statement-FY2025-26.pdf');
    await a.api.salaryStatementPdf('2025/26');
    expect(a.downloads).toEqual([
      { url: 'https://x/api/v1/hr/me/salary-statement/2025-26/pdf', headers: { Authorization: 'Bearer t' }, fileName: 'Salary-statement-FY2025-26.pdf' },
      { url: 'https://x/api/v1/hr/me/salary-statement/2025%2F26/pdf', headers: { Authorization: 'Bearer t' }, fileName: 'Salary-statement-FY202526.pdf' },
    ]);
  });
});

describe('sharePdf', () => {
  const isAvailable = Sharing.isAvailableAsync as jest.Mock;
  const share = Sharing.shareAsync as jest.Mock;
  beforeEach(() => { isAvailable.mockResolvedValue(true); share.mockClear(); });

  test('opens the share sheet with the downloaded PDF', async () => {
    await sharePdf('file:///cache/payslip-1.pdf', 'Payslip October 2026');
    expect(share).toHaveBeenCalledWith('file:///cache/payslip-1.pdf', { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Payslip October 2026' });
  });
  test('no share sheet → a clear error, nothing shared', async () => {
    isAvailable.mockResolvedValue(false);
    await expect(sharePdf('file:///x.pdf', 't')).rejects.toThrow(SHARE_UNAVAILABLE);
    expect(share).not.toHaveBeenCalled();
  });
  test('web build → clear error', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      await expect(sharePdf('file:///x.pdf', 't')).rejects.toThrow(SHARE_UNAVAILABLE);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});
