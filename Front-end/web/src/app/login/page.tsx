import LoginClient from './LoginClient';
import { pickAuthPageParams } from '@/lib/authPageParams';

/**
 * A server page on purpose: it reads the URL here and passes the parameters down,
 * so the form is in the HTML the visitor receives. See the note on LoginClient.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = pickAuthPageParams(await searchParams);
  return <LoginClient {...params} />;
}
