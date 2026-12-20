/** What a page shows while its feature is switched off. Plain, no blame. */
export default function FeatureOff({ name }: { name?: string }) {
  return (
    <div role="status" className="mx-auto my-16 max-w-md rounded-lg border border-gray-200 bg-white p-6 text-center">
      <p className="text-base font-semibold text-gray-900">{name ? `${name} is` : 'This is'} temporarily unavailable</p>
      <p className="mt-2 text-sm text-gray-600">It will be back soon. Please check again later.</p>
    </div>
  );
}
