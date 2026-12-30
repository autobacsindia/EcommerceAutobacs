'use client';

import { useState, useEffect } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { salesRepMessage, userDeletedMessage } from '@/components/admin/adminMessages';
import { adminKeys } from '@/hooks/queries/keys';
import { Plus, Trash2, Search, Eye, X, BadgeCheck } from 'lucide-react';
import { displayEmail } from '@/lib/internalEmail';

interface Address {
  fullName: string;
  phone: string;
  isDefault: boolean;
}

interface User {
  _id: string;
  name: string;
  email: string;
  role: 'customer' | 'admin';
  isActive: boolean;
  isSalesRep?: boolean;
  createdAt: string;
  addresses?: Address[];
}

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;

interface UsersResponse {
  users: User[];
  pagination: { total: number; page: number; pages: number; limit: number };
}

export default function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);

  // Server-side search/filter/pagination via TanStack Query. keepPreviousData
  // keeps the current table (and focused search input) up while the next
  // page/filter loads — no full-page skeleton flash after the first load.
  const listParams = {
    search: debouncedSearch || undefined,
    role: roleFilter !== 'all' ? roleFilter : undefined,
    page: String(page),
  };
  const listKey = adminKeys.list('users', listParams);
  const { data, isPending, isFetching, isError } = useQuery({
    queryKey: listKey,
    queryFn: async (): Promise<UsersResponse> => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.append('search', debouncedSearch);
      if (roleFilter !== 'all') params.append('role', roleFilter);
      params.append('page', String(page));
      params.append('limit', String(PAGE_SIZE));
      const response = await apiClient.get(`/users?${params.toString()}`) as any;
      return {
        users: response.users || [],
        pagination: response.pagination || { total: 0, page: 1, pages: 1, limit: PAGE_SIZE },
      };
    },
    placeholderData: keepPreviousData,
  });

  const users = data?.users ?? [];
  const pagination = data?.pagination ?? { total: 0, page: 1, pages: 1, limit: PAGE_SIZE };
  const loading = isFetching; // disables the pager + shows "Loading…" during a fetch

  // Seed the search box from a `?search=` deep link (e.g. from a lead's "View
  // account"). Read via window to avoid the useSearchParams Suspense requirement.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('search');
    if (q) setSearchTerm(q);
  }, []);

  // Debounce the free-text search so we hit the backend once the admin pauses,
  // not on every keystroke. Resetting to page 1 keeps results and pager in sync.
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchTerm]);

  const toggleRep = async (user: User) => {
    const next = !user.isSalesRep;
    try {
      await apiClient.put(`/users/${user._id}`, { isSalesRep: next });
      showActionMessage(salesRepMessage(user, next));
      // Optimistically update the current page's cache (no pagination change).
      queryClient.setQueryData<UsersResponse>(listKey, (old) =>
        old ? { ...old, users: old.users.map((u) => (u._id === user._id ? { ...u, isSalesRep: next } : u)) } : old
      );
    } catch (err: any) {
      alert(err.message || 'Failed to update sales-rep status');
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm('Are you sure you want to delete this user? This action cannot be undone.')) return;

    try {
      await apiClient.delete(`/users/${id}`);
      // Optimistically drop the row from the current page (matches the prior
      // behaviour); other cached pages refresh on next visit via staleTime.
      queryClient.setQueryData<UsersResponse>(listKey, (old) =>
        old ? { ...old, users: old.users.filter((u) => u._id !== id) } : old
      );
      showActionMessage(userDeletedMessage(id, name));
    } catch (err: any) {
      alert(err.message || 'Failed to delete user');
    }
  };

  // Full-page skeleton only on the very first load — subsequent search/filter/page
  // fetches keep the page (and the focused search input) mounted (keepPreviousData).
  if (isPending) {
    return (
      <div className="p-8">
        <div className="flex justify-between items-center mb-8">
          <h1 className="text-3xl font-bold">Users Management</h1>
          <div className="h-10 w-32 bg-gray-200 rounded animate-pulse"></div>
        </div>
        
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="divide-y divide-gray-200">
            {[...Array(5)].map((_, index) => (
              <div key={index} className="p-4 animate-pulse">
                <div className="flex items-center justify-between">
                  <div className="h-6 w-1/4 bg-gray-200 rounded"></div>
                  <div className="flex space-x-2">
                    <div className="h-8 w-8 bg-gray-200 rounded"></div>
                    <div className="h-8 w-8 bg-gray-200 rounded"></div>
                    <div className="h-8 w-8 bg-gray-200 rounded"></div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-8">
      <div className="flex justify-between items-center mb-8">
        <h1 className="text-3xl font-bold">Users Management</h1>
        <button className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Add User
        </button>
      </div>

      <div className="mb-6 flex gap-4">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
          <input
            type="text"
            placeholder="Search by name, email, or phone..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border rounded-lg"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}
          className="border rounded-lg px-4 py-2"
        >
          <option value="all">All Roles</option>
          <option value="customer">Customer</option>
          <option value="admin">Admin</option>
        </select>
      </div>

      {isError && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Couldn&apos;t load users — the server may be unavailable. Retry search or reload the page.
        </div>
      )}

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                User
              </th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                Role
              </th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                Status
              </th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                Joined
              </th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {users.map((user) => (
              <tr key={user._id} className="hover:bg-gray-50">
                <td className="px-6 py-4 whitespace-nowrap">
                  <div className="text-sm font-medium text-gray-900">{user.name}</div>
                  <div className="text-sm text-gray-500">{displayEmail(user.email)}</div>
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 py-1 text-xs rounded-full ${
                    user.role === 'admin'
                      ? 'bg-purple-100 text-purple-800'
                      : 'bg-sky-100 text-sky-800'
                  }`}>
                    {user.role}
                  </span>
                  {user.isSalesRep && (
                    <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 text-xs text-emerald-800">
                      <BadgeCheck className="h-3 w-3" /> Rep
                    </span>
                  )}
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 py-1 text-xs rounded-full ${
                    user.isActive 
                      ? 'bg-green-100 text-green-800' 
                      : 'bg-red-100 text-red-800'
                  }`}>
                    {user.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                  {new Date(user.createdAt).toLocaleDateString('en-IN')}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                  <div className="flex gap-2">
                    <button
                      onClick={() => setSelectedUser(user)}
                      className="text-blue-600 hover:text-blue-900"
                      title="View Details"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => toggleRep(user)}
                      className={user.isSalesRep ? 'text-emerald-600 hover:text-emerald-900' : 'text-gray-400 hover:text-gray-600'}
                      title={user.isSalesRep ? 'Remove as sales rep' : 'Make sales rep'}
                    >
                      <BadgeCheck className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(user._id, user.name)}
                      className="text-red-600 hover:text-red-900"
                      title="Delete User"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {users.length === 0 && (
        <div className="text-center py-12 text-gray-500">
          {loading ? 'Loading…' : 'No users found'}
        </div>
      )}

      {/* Pagination — server-driven; the whole collection is searched, so the pager
          reflects total matches, not just the loaded page. */}
      {pagination.pages > 1 && (
        <div className="mt-6 flex items-center justify-between">
          <p className="text-sm text-gray-500">
            {pagination.total} user{pagination.total === 1 ? '' : 's'} · page {pagination.page} of {pagination.pages}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || loading}
              className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
              disabled={page >= pagination.pages || loading}
              className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* User Details Modal */}
      {selectedUser && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-6 w-full max-w-md relative shadow-xl">
            <button 
              onClick={() => setSelectedUser(null)}
              className="absolute top-4 right-4 text-gray-500 hover:text-gray-700"
            >
              <X className="h-6 w-6" />
            </button>
            
            <h2 className="text-2xl font-bold mb-6 text-gray-800">User Details</h2>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-500 mb-1">Name</label>
                <p className="text-lg text-gray-900 font-medium">{selectedUser.name}</p>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-500 mb-1">Email ID</label>
                <p className="text-lg text-gray-900">{displayEmail(selectedUser.email)}</p>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-500 mb-1">Phone Number</label>
                <div className="text-lg text-gray-900">
                  {selectedUser.addresses && selectedUser.addresses.length > 0
                    ? selectedUser.addresses.map((addr, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <span>{addr.phone}</span>
                          {addr.isDefault && (
                            <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">Default</span>
                          )}
                        </div>
                      ))
                    : <span className="text-gray-400 italic">No phone number available</span>}
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block text-sm font-medium text-gray-500 mb-1">Role</label>
                  <span className={`px-3 py-1 text-sm rounded-full inline-block ${
                    selectedUser.role === 'admin' 
                      ? 'bg-purple-100 text-purple-800' 
                      : 'bg-sky-100 text-sky-800'
                  }`}>
                    {selectedUser.role}
                  </span>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-500 mb-1">Status</label>
                  <span className={`px-3 py-1 text-sm rounded-full inline-block ${
                    selectedUser.isActive 
                      ? 'bg-green-100 text-green-800' 
                      : 'bg-red-100 text-red-800'
                  }`}>
                    {selectedUser.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-500 mb-1">Joined On</label>
                <p className="text-gray-900">{new Date(selectedUser.createdAt).toLocaleDateString('en-IN')}</p>
              </div>
            </div>
            
            <div className="mt-8 flex justify-end">
              <button
                onClick={() => setSelectedUser(null)}
                className="bg-gray-100 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-200 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}