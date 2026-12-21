/**
 * Shown by the /team, /hr and /admin layouts when the backend could not check the
 * session. The person is most likely still signed in, so sending them to the login
 * page (as this used to) only made an outage look like a lost password.
 *
 * A plain link to the panel, not a client button: it re-asks the server and works
 * without any script.
 */
export default function PanelUnavailable({ homeHref }: { homeHref: string }) {
  return (
    <main role="alert" className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-bold text-gray-900">We can&apos;t reach the server right now</h1>
      <p className="mt-2 text-sm text-gray-600">
        You don&apos;t need to sign in again. Please wait a minute, then try again.
      </p>
      {/* A full page load on purpose: next/link could answer from its cache. */}
      <a href={homeHref} className="mt-6 rounded-md bg-gray-900 px-5 py-2.5 text-sm font-semibold text-white">
        Try again
      </a>
    </main>
  );
}
