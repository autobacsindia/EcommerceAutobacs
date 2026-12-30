/**
 * Beside the marketing Orders list (marketingApi.orders):
 *   GET /staff/attribution/sellers                  the salesmen to filter by (admin, marketing)
 *   GET /staff/orders/export?from=&to=&format=      the file; the server decides which orders and columns
 */
import { exportErrorText, exportFileName, exportPath, type ExportFormat, type ExportRange } from '../lib/ordersExport';
import type { FilterOption } from '../lib/listFilters';
import type { Http } from './http';

export interface SiteOrdersApi {
  sellers(): Promise<FilterOption[]>;
  /** Downloads into the app's cache and returns the file's address. */
  exportFile(range: ExportRange, format: ExportFormat): Promise<string>;
}

export function createSiteOrdersApi({ http, baseUrl, download }: {
  http: Http; baseUrl: string; download: (url: string, headers: Record<string, string>, fileName: string) => Promise<string>;
}): SiteOrdersApi {
  return {
    sellers: async () => ((await http.get<{ sellers?: { id: string; name: string }[] }>('/staff/attribution/sellers')).sellers ?? []).map((s) => ({ value: s.id, label: s.name })),
    async exportFile(range, format) {
      try {
        return await download(`${baseUrl}${exportPath(range, format)}`, await http.authHeader(), exportFileName(range, format));
      } catch (err) {
        // Never the raw error: it can carry the address.
        throw new Error(exportErrorText(err, range));
      }
    },
  };
}

export const createMockSiteOrdersApi = (): SiteOrdersApi => ({
  sellers: async () => [{ value: 'r1', label: 'Anoop' }],
  async exportFile() { throw new Error('The demo has no file to export.'); },
});
