import InstallerRequestsList from '@/components/installerRequests/InstallerRequestsList';

/** Orders whose customer needs an installer. Operations works from it (GTM and Procurement too, once the installer journey is on); the admin sees the same page. */
export default function InstallerRequestsPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Installer needed</h1>
      <p className="mb-6 text-sm text-gray-500">
        Orders the team marked because the customer needs someone to fit the parts. Open an order here to do your
        team&rsquo;s part. Everyone on the order can see it.
      </p>
      <InstallerRequestsList />
    </div>
  );
}
