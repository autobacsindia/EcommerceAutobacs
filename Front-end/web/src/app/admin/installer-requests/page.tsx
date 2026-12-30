import InstallerRequestsPage from '@/app/team/installer-requests/page';
import CustomerMessageEditor from '@/components/installerRequests/CustomerMessageEditor';

/** The same list Operations works from, and the wording of the email customers get about their date. */
export default function AdminInstallerRequestsPage() {
  return (
    <>
      <InstallerRequestsPage />
      <div className="max-w-4xl"><CustomerMessageEditor /></div>
    </>
  );
}
