import CustomerCallsList from '@/components/lifeCycle/CustomerCallsList';

/** New orders whose customer GTM still has to call (the order life cycle). */
export default function CustomerCallsPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Customers to call</h1>
      <p className="mb-6 text-sm text-gray-500">
        New orders whose customer has not been called yet. Ask what they need, whether they want fitting, and agree a
        handover date. Every team then sees the date on the order.
      </p>
      <CustomerCallsList />
    </div>
  );
}
