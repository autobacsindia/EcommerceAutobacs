'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useRequireAuth } from '@/lib/hooks/useRequireAuth';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import apiClient from '@/lib/api';
import orderService from '@/lib/services/orderService';
import { API_ENDPOINTS } from '@/lib/constants';
import { Package, Eye, Filter, Search, ChevronDown } from 'lucide-react';
import OrderHistorySkeleton from '@/components/skeletons/OrderHistorySkeleton';
import { formatLongDateTimeIST } from '@/lib/datetime';
import ParcelProgressBadge from '@/components/orders/shared/ParcelProgressBadge';
import { hasCancellations } from '@/lib/orderFulfilment';
import { variantDisplayName } from '@/lib/orderLines';
import type { ShipmentSummary } from '@/lib/orderFulfilment';
import { PaymentStatusTag } from '@/components/orders/PaymentSummary';
import { formatRupees } from '@/lib/formatRupees';
import ChristmasPageBand from '@/components/festival/ChristmasPageBand';
import { customerOrderRef } from '@/lib/orderRef';

interface Order {
  _id: string;
  orderNumber: string;
  createdAt: string;
  status: string;
  totalAmount: number;
  /** The total with price changes the customer paid after ordering (server figure); null when none. */
  totalNow?: number | null;
  paymentStatus?: string;
  preOrder?: { bookingId: string; confirmedAt?: string | null } | null;
  gatewayOffer?: { discount: number; amountPaid: number } | null;
  items: Array<{
    product?: { _id: string; name: string };
    productId?: { _id: string; name: string };
    quantity: number;
    price: number;
    /**
     * Which model of a variable product. Already on the wire — CUSTOMER_LIST_FIELDS
     * projects `items` whole — so this costs no extra field and no extra request.
     */
    name?: string; variantLabel?: string | null;
  }>;
  trackingNumber?: string;
  /**
   * Parcels. Already on the wire — the list endpoint returns whole order documents —
   * so the split-order badge below costs no extra request.
   */
  shipments?: ShipmentSummary[];
  /** Cancelled lines, for the partial-cancellation badge. Also already on the wire. */
  cancellations?: Array<{ _id: string; lines?: Array<{ itemId: string; quantity: number }> }>;
  /**
   * Business-purchase marker. Only `type` and `gstin` are projected onto this
   * list (repositories/orderProjections.js CUSTOMER_LIST_FIELDS) — the rest of
   * the buyer block is detail-page material. Absent on individual and legacy
   * orders.
   */
  buyer?: { type?: 'individual' | 'enterprise'; gstin?: string };
}

export default function OrdersPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [filteredOrders, setFilteredOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc'>('date-desc');

  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const ordersPerPage = 10;

  useRequireAuth();

  useEffect(() => {
    if (isAuthenticated) fetchOrders();
  }, [isAuthenticated, currentPage]);

  useEffect(() => {
    applyFiltersAndSort();
  }, [orders, statusFilter, searchQuery, sortBy]);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      const response = await orderService.getUserOrders(currentPage, ordersPerPage);
      setOrders((response.orders as unknown as Order[]) || []);
      setTotalPages(response.pagination?.totalPages || 1);
    } catch (err: any) {
      setError(err.message || 'Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  const applyFiltersAndSort = () => {
    let filtered = [...orders];
    if (statusFilter !== 'all') {
      filtered = filtered.filter(order => order.status.toLowerCase() === statusFilter.toLowerCase());
    }
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(order =>
        order._id.toLowerCase().includes(query) ||
        order.items.some(item => {
          const product = item.product || item.productId;
          return (item.name || product?.name || '').toLowerCase().includes(query);
        })
      );
    }
    filtered.sort((a, b) => {
      switch (sortBy) {
        case 'date-desc': return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'date-asc': return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'amount-desc': return b.totalAmount - a.totalAmount;
        case 'amount-asc': return a.totalAmount - b.totalAmount;
        default: return 0;
      }
    });
    setFilteredOrders(filtered);
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      pending: 'bg-yellow-500/10 text-yellow-700 border-yellow-500/30',
      confirmed: 'bg-gold/10 text-gold border-gold/30',
      processing: 'bg-gold/10 text-gold border-gold/40/30',
      shipped: 'bg-orange-500/10 text-orange-700 border-orange-500/30',
      delivered: 'bg-green-500/10 text-green-700 border-green-500/30',
      cancelled: 'bg-red-500/10 text-red-600 border-red-500/30',
      refunded: 'bg-obsidian-raised text-ink/70 border-hairline',
      failed: 'bg-red-500/10 text-red-600 border-red-500/30',
    };
    return colors[status.toLowerCase()] || 'bg-obsidian-raised text-ink/70 border-hairline';
  };

  const getStatusIcon = (status: string) => {
    const icons: Record<string, string> = {
      pending: '🕐',
      confirmed: '✓',
      processing: '📦',
      shipped: '🚚',
      delivered: '✅',
      cancelled: '❌',
      refunded: '💰',
      failed: '❌',
    };
    return icons[status.toLowerCase()] || '📋';
  };

  if (authLoading || loading) return <OrderHistorySkeleton />;
  if (!isAuthenticated) return null;

  if (error) {
    return (
      <div className="min-h-screen bg-obsidian-deep flex items-center justify-center">
        <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-6 text-center max-w-md mx-4">
          <Package className="mx-auto h-12 w-12 text-red-600 mb-4" />
          <p className="text-ink/70 font-display mb-4">{error}</p>
          <button
            onClick={fetchOrders}
            className="bg-gold hover:opacity-90 text-white font-display font-bold px-4 py-2 rounded-full transition-colors text-[15px]"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="min-h-screen bg-obsidian-deep flex items-center justify-center">
        <div className="text-center max-w-md mx-auto py-16 px-4">
          <Package className="mx-auto h-20 w-20 text-ink-muted/50 mb-6" />
          <h2 className="text-3xl font-display font-bold text-ink tracking-[-0.01em] mb-3">No Orders Yet</h2>
          <p className="text-ink/70 font-display mb-8">Start shopping to place your first order and track it here</p>
          <button
            onClick={() => router.push('/products')}
            className="bg-gold hover:opacity-90 text-white font-display font-bold px-8 py-3 rounded-full transition-colors"
          >
            Browse Products
          </button>
        </div>
      </div>
    );
  }

  const selectClass = 'w-full min-w-0 sm:w-auto bg-obsidian-raised border border-hairline text-ink/70 rounded-lg px-4 py-2 text-sm focus:outline-none focus:border-gold font-display';

  return (
    <div className="min-h-screen bg-obsidian-deep py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <ChristmasPageBand />
        {/* Header */}
        <div className="mb-10">
          <p className="font-display text-[12px] uppercase tracking-[0.12em] text-gold font-semibold">Account</p>
          <h1 className="mt-4 text-[clamp(24px,3vw,36px)] font-bold leading-[0.95] tracking-[-0.01em] text-ink">My Orders</h1>
          <p className="mt-3 font-display text-[13px] tracking-[0.04em] text-ink-muted">Track and manage your orders</p>
        </div>

        {/* Filters and Search */}
        <div className="bg-obsidian border border-hairline rounded-lg p-4 mb-6">
          <div className="flex flex-col md:flex-row gap-4">
            <div className="flex-1">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted h-4 w-4" />
                <input
                  type="text"
                  placeholder="Search by order ID or product name..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 bg-obsidian-raised border border-hairline text-ink placeholder:text-ink-muted rounded-lg focus:outline-none focus:border-gold font-display text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectClass}>
                <option value="all">All Status</option>
                <option value="awaiting_payment">Awaiting payment</option>
                <option value="processing">Processing</option>
                <option value="shipped">Shipped</option>
                <option value="delivered">Delivered</option>
                <option value="returned">Returned</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)} className={selectClass}>
                <option value="date-desc">Newest First</option>
                <option value="date-asc">Oldest First</option>
                <option value="amount-desc">Highest Amount</option>
                <option value="amount-asc">Lowest Amount</option>
              </select>
            </div>
          </div>

          {(statusFilter !== 'all' || searchQuery) && (
            <div className="mt-3 flex items-center gap-2 text-sm">
              <span className="text-ink-muted font-display">Active filters:</span>
              {statusFilter !== 'all' && (
                <span className="bg-gold/10 text-gold border border-gold/30 px-2 py-0.5 rounded-full text-[15px] font-display font-bold">
                  {statusFilter}
                </span>
              )}
              {searchQuery && (
                <span className="bg-gold/10 text-gold border border-gold/30 px-2 py-0.5 rounded-full text-[15px] font-display font-bold">
                  &ldquo;{searchQuery}&rdquo;
                </span>
              )}
              <button
                onClick={() => { setStatusFilter('all'); setSearchQuery(''); }}
                className="text-gold hover:text-ink font-display text-xs ml-2 transition-colors"
              >
                Clear all
              </button>
            </div>
          )}
        </div>

        {/* Results count */}
        <div className="mb-4">
          <p className="text-ink-muted font-display text-sm">
            Showing {filteredOrders.length} of {orders.length} order{orders.length !== 1 ? 's' : ''}
          </p>
        </div>

        {/* Orders list */}
        {filteredOrders.length === 0 ? (
          <div className="text-center py-12 bg-obsidian border border-hairline rounded-lg">
            <p className="text-ink-muted font-display">No orders match your filters</p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredOrders.map((order) => (
              <div key={order._id} className="bg-obsidian border border-hairline rounded-lg p-6 hover:border-gold/40 transition-colors">
                <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-4 mb-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <span className="text-xl">{getStatusIcon(order.status)}</span>
                      <div>
                        <h3 className="font-display text-ink tracking-[-0.01em]">
                          Order {customerOrderRef(order._id)}
                        </h3>
                        <p className="text-ink-muted font-display text-sm">
                          {formatLongDateTimeIST(order.createdAt)}
                        </p>
                      </div>
                    </div>
                    {order.trackingNumber && (
                      <p className="text-sm text-ink/70 font-display mt-2">
                        📍 Tracking: <span className="font-mono text-gold">{order.trackingNumber}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
                    <span className={`px-3 py-1 rounded-full text-[15px] font-display font-bold border ${getStatusColor(order.status)}`}>
                      {order.status.charAt(0).toUpperCase() + order.status.slice(1)}
                    </span>
                    {/*
                      Split orders only. `order.status` sits at "Shipped" until the LAST
                      parcel lands, so a customer already holding one of two boxes was
                      shown exactly what someone holding nothing was shown. Null for a
                      single-parcel or legacy order, where the status already says it all.
                    */}
                    <ParcelProgressBadge
                      order={order}
                      className="px-2 py-0.5 rounded-full text-[15px] font-display font-bold border border-gold/30 text-gold/90"
                    />
                    {/*
                      Partly cancelled orders keep a live fulfilment status (`processing`
                      or `shipped`), so without this the list gives no sign that part of
                      the order was killed and refunded. Only PARTIAL: a wholly cancelled
                      order already reads `Cancelled` in the status chip above.
                    */}
                    {hasCancellations(order) && order.status.toLowerCase() !== 'cancelled' && (
                      <span className="px-2 py-0.5 rounded-full text-[15px] font-display font-bold border border-red-500/30 text-red-600">
                        Part cancelled
                      </span>
                    )}
                    {/*
                      Business purchases. A trade customer scanning their history
                      for the orders that carry a GSTIN is exactly why the two
                      fields were added to the list projection — the GSTIN itself
                      is in the title so it is reachable without opening the order.
                    */}
                    {order.buyer?.type === 'enterprise' && (
                      <span
                        title={order.buyer.gstin ? `GSTIN ${order.buyer.gstin}` : undefined}
                        className="px-2 py-0.5 rounded-full text-[15px] font-display font-bold border border-gold/30 text-gold/90"
                      >
                        Business
                      </span>
                    )}
                  </div>
                </div>

                <div className="border-t border-hairline pt-4 mb-4">
                  <p className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-3">
                    {order.items.length} item{order.items.length !== 1 ? 's' : ''}
                  </p>
                  <div className="space-y-2">
                    {order.items.slice(0, 3).map((item, index) => {
                      const product = item.product || item.productId;
                      return (
                        <div key={index} className="flex justify-between text-sm">
                          {/*
                            Flat string, not a sub-line: this preview is a single
                            row per item with the price hard-right, so the model has
                            to ride on the name. `variantDisplayName` is the same
                            rule the admin pickers use, so the two never disagree.
                          */}
                          <span className="text-ink/70 font-display">
                            {variantDisplayName(item.name || product?.name, item.variantLabel, 'Unknown Product')} × {item.quantity}
                          </span>
                          <span className="text-ink-muted font-display">{formatRupees((item.price * item.quantity), { exact: true })}</span>
                        </div>
                      );
                    })}
                    {order.items.length > 3 && (
                      <p className="text-sm text-gold font-display">
                        +{order.items.length - 3} more item{order.items.length - 3 !== 1 ? 's' : ''}...
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 border-t border-hairline pt-4">
                  <div>
                    <span className="text-ink-muted font-display text-sm">Total Amount: </span>
                    <span className="text-2xl font-display font-bold text-gold">
                      {formatRupees(order.totalNow ?? order.totalAmount, { exact: true })}
                    </span>
                    {order.totalNow != null && (
                      <p className="text-sm text-ink-muted font-display">
                        Includes the price change of {formatRupees(order.totalNow - order.totalAmount, { exact: true })} you paid after ordering
                      </p>
                    )}
                    {order.gatewayOffer?.discount ? (
                      <p className="text-sm text-ink-muted font-display">
                        You paid {formatRupees(order.gatewayOffer.amountPaid, { exact: true })} · {formatRupees(order.gatewayOffer.discount, { exact: true })} Razorpay offer
                      </p>
                    ) : null}
                    <div className="mt-2"><PaymentStatusTag paymentStatus={order.paymentStatus} tokenPaid={!!order.preOrder?.confirmedAt} /></div>
                  </div>
                  <Link
                    href={`/orders/${order._id}`}
                    className="flex items-center justify-center gap-2 bg-gold hover:opacity-90 text-white font-display font-bold px-6 py-2.5 rounded-full transition-colors text-[15px]"
                  >
                    <Eye className="h-4 w-4" />
                    View Details
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="mt-8 flex justify-center gap-2">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="px-4 py-2 bg-obsidian-raised border border-hairline text-ink/70 rounded-full hover:bg-obsidian-raised hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed font-display font-bold text-[15px] transition-colors"
            >
              Previous
            </button>
            <span className="px-4 py-2 bg-gold/10 border border-gold/30 text-gold rounded-lg font-display font-bold text-sm">
              Page {currentPage} of {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="px-4 py-2 bg-obsidian-raised border border-hairline text-ink/70 rounded-full hover:bg-obsidian-raised hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed font-display font-bold text-[15px] transition-colors"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
