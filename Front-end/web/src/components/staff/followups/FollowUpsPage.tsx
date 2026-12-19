'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import TeamLeadsList from '@/components/staff/leads/TeamLeadsList';
import MetaLeadsList from '@/components/staff/leads/MetaLeadsList';
import WhatsAppChatsPage from '@/components/staff/whatsapp/WhatsAppChatsPage';
import DailyTargetCard from '@/components/staff/salesActivity/DailyTargetCard';
import CheckoutRescueList from './CheckoutRescueList';
import { FOLLOW_UP_TABS, PROJECT_TAB, subOf, tabOf } from './followUpTabs';

const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium ${on ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`;

/**
 * GTM Follow-ups: a tab per lead source (?src=), a sub-tab where a source has parts
 * (?sub=). Changing tab drops the old tab's filters, since each list keeps its own in
 * the address. The server decides who may see and do what on every list. Wrap in <Suspense>.
 */
export default function FollowUpsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = tabOf(params.get('src'));
  const sub = subOf(tab, params.get('sub'));
  const go = (src: string, subKey?: string) => {
    const next = new URLSearchParams({ src, ...(subKey ? { sub: subKey } : {}) });
    router.replace(`${pathname}?${next}`, { scroll: false });
  };

  return (
    <div className="space-y-4">
      <DailyTargetCard />
      <div role="tablist" aria-label="Lead source" className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
        {FOLLOW_UP_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={t.key === tab.key} onClick={() => go(t.key)} className={pill(t.key === tab.key)}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="text-sm text-gray-500">{tab.hint}</p>
      {tab.subs && (
        <div role="tablist" aria-label={`${tab.label}: which list`} className="flex flex-wrap gap-2">
          {tab.subs.map((s) => (
            <button key={s.key} type="button" role="tab" aria-selected={s.key === sub?.key} onClick={() => go(tab.key, s.key)}
              className={`rounded-lg px-3 py-1 text-sm ${s.key === sub?.key ? 'bg-red-50 font-semibold text-red-700 ring-1 ring-red-200' : 'text-gray-600 hover:bg-gray-100'}`}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      {sub?.note && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{sub.note}</p>}

      {/* key: a new tab is a new list (fresh paging), never the old one's pages. */}
      <div key={`${tab.key}:${sub?.key ?? ''}`}>
        {tab.key === 'waplify' && <WhatsAppChatsPage />}
        {tab.key === 'meta' && <MetaLeadsList />}
        {tab.key === 'rexa' && <TeamLeadsList source="whatsapp_chat" />}
        {tab.key === 'projects' && (sub?.source ? <TeamLeadsList source={sub.source} /> : <MetaLeadsList tabMatch={PROJECT_TAB} />)}
        {tab.key === 'website' && sub?.key === 'rescue' && <CheckoutRescueList />}
        {tab.key === 'website' && sub?.source && <TeamLeadsList source={sub.source} />}
      </div>
    </div>
  );
}
