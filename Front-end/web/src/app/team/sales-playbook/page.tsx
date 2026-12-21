import Link from 'next/link';
import {
  ArrowRight, BadgeCheck, Ban, BookOpen, Check, CircleHelp, Handshake, MessageCircle, MessagesSquare, PhoneCall, Repeat, Search, ShieldCheck, Sparkles, Timer, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  AFTER_SALE, BUYERS, CONVERSATIONS, DOS_AND_DONTS, ETIQUETTE, EVIDENCE, EVIDENCE_NOTE, FACTS, FOLLOW_UP, GLOSSARY, GOLDEN_RULES, JOURNEY, NEVER_SAY, OBJECTIONS,
  PANEL_STEPS, PLAYBOOK_SECTIONS, QUESTIONS, type FollowUpStep,
} from '@/lib/sales/salesPlaybook';
import { DailyTargets, PointsRules } from '@/components/staff/playbook/LivePlaybook';

/**
 * /team/sales-playbook — how we sell, for the GTM team.
 *
 * Reference content from lib/sales/salesPlaybook.ts. Only the daily targets and the
 * Roav Points rules are read live (LivePlaybook.tsx), because the admin can change them.
 * A server component inside the team layout, which has already checked the
 * session (app/team/layout.tsx) and marks the whole panel noindex; /team is also
 * disallowed in robots.ts and is never in the sitemap. The menu shows it to GTM
 * only (TeamLayoutClient navFor); it holds no customer data.
 */

const STEP_ICONS: LucideIcon[] = [Sparkles, Search, BadgeCheck, CircleHelp, Handshake, Repeat];
const RULE_ICONS: LucideIcon[] = [Timer, Search, ShieldCheck];
const ETIQUETTE_ICONS: LucideIcon[] = [MessageCircle, PhoneCall, MessagesSquare];

const title = (id: string) => PLAYBOOK_SECTIONS.find((s) => s.id === id)?.title ?? '';

function Section({ id, intro, children }: { id: string; intro: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 space-y-3">
      <div>
        <h2 id={`${id}-title`} className="text-lg font-semibold text-gray-900">{title(id)}</h2>
        <p className="text-sm text-gray-600">{intro}</p>
      </div>
      {children}
    </section>
  );
}

function Timeline({ steps, label }: { steps: FollowUpStep[]; label: string }) {
  return (
    <ol aria-label={label} className={`grid gap-3 sm:grid-cols-2 ${steps.length === 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
      {steps.map((s, i) => (
        <li key={s.when} className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">{i + 1}</span>
            <span className="text-sm font-semibold text-gray-900">{s.when}</span>
          </div>
          <p className="mt-2 text-sm text-gray-700">{s.what}</p>
          <p className="mt-2 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">“{s.example}”</p>
        </li>
      ))}
    </ol>
  );
}

export default function SalesPlaybookPage() {
  return (
    <div className="max-w-5xl space-y-10">
      <header className="space-y-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-blue-700">
            <BookOpen className="h-4 w-4" aria-hidden="true" /> GTM team
          </p>
          <h1 className="text-2xl font-bold text-gray-900">Sales playbook</h1>
          <p className="max-w-2xl text-sm text-gray-600">
            How we talk to customers and close a sale at Autobacs India. Read it once, then keep it open while you chat. Every line here is something we really do.
          </p>
        </div>
        <ul aria-label="The three habits that matter most" className="grid gap-3 sm:grid-cols-3">
          {GOLDEN_RULES.map((r, i) => {
            const Icon = RULE_ICONS[i] ?? Sparkles;
            return (
              <li key={r.title} className="rounded-xl border border-blue-200 bg-blue-50 p-4">
                <Icon className="h-5 w-5 text-blue-700" aria-hidden="true" />
                <p className="mt-2 text-base font-semibold text-gray-900">{r.title}</p>
                <p className="mt-1 text-sm text-gray-700">{r.text}</p>
              </li>
            );
          })}
        </ul>
        <nav aria-label="Playbook sections" className="flex flex-wrap gap-2">
          {PLAYBOOK_SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 transition-colors hover:border-blue-600 hover:text-blue-700">
              {s.title}
            </a>
          ))}
        </nav>
      </header>

      <Section id="journey" intro="Every sale follows the same six steps. Do them in order — do not jump to the price.">
        <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {JOURNEY.map((step, i) => {
            const Icon = STEP_ICONS[i] ?? Sparkles;
            return (
              <li key={step.name} className="flex flex-col rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-[#fff]">{i + 1}</span>
                  <div>
                    <h3 className="flex items-center gap-1.5 text-base font-semibold text-gray-900">
                      {step.name} <Icon className="h-4 w-4 text-blue-700" aria-hidden="true" />
                    </h3>
                    <p className="text-xs text-gray-600">{step.goal}</p>
                  </div>
                </div>
                <ul className="mt-3 flex-1 space-y-1.5 text-sm text-gray-700">
                  {step.actions.map((a) => (
                    <li key={a} className="flex gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" /> <span>{a}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                  <span className="block text-xs font-semibold uppercase tracking-wide text-emerald-800">You can say</span>
                  “{step.say}”
                </p>
              </li>
            );
          })}
        </ol>
      </Section>

      <Section id="panel" intro="The same sale, step by step in this panel. The limits here are the ones the panel really uses.">
        <ol className="grid gap-3 md:grid-cols-2">
          {PANEL_STEPS.map((step, i) => (
            <li key={step.title} className="flex flex-col rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800" aria-hidden="true">{i + 1}</span>
                {step.title}
              </h3>
              <ul className="mt-2 flex-1 list-disc space-y-1.5 pl-5 text-sm text-gray-700">
                {step.points.map((p) => <li key={p}>{p}</li>)}
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                {step.links.map((l) => (
                  <Link key={l.href} href={l.href} className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100">
                    {l.label} <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="points" intro="Read from the panel now, so these are always today's rules.">
        <div className="grid gap-3 md:grid-cols-2">
          <DailyTargets />
          <PointsRules />
        </div>
      </Section>

      <Section id="questions" intro="Ask these before you recommend anything. One question at a time.">
        <ul className="grid gap-3 sm:grid-cols-2">
          {QUESTIONS.map((q) => (
            <li key={q.ask} className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-sm font-semibold text-gray-900">“{q.ask}”</p>
              <p className="mt-1 text-sm text-gray-600">{q.why}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="dos" intro="The same situation, done right and done wrong.">
        <ul className="space-y-2">
          {DOS_AND_DONTS.map((d) => (
            <li key={d.do} className="grid gap-2 sm:grid-cols-2">
              <p className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span><span className="font-semibold">Do: </span>{d.do}</span>
              </p>
              <p className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                <X className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span><span className="font-semibold">Don&apos;t: </span>{d.dont}</span>
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="objections" intro="A doubt is not a “no”. Pause, ask one question to understand it, then answer. (A doubt like this is called an “objection”.)">
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="hidden bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-600 md:table-header-group">
              <tr>
                <th scope="col" className="px-4 py-3">The customer says</th>
                <th scope="col" className="px-4 py-3">What it usually means</th>
                <th scope="col" className="px-4 py-3">Ask first</th>
                <th scope="col" className="px-4 py-3">Then say</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {OBJECTIONS.map((o) => (
                <tr key={o.says} className="block p-4 md:table-row md:p-0">
                  <th scope="row" className="block pb-1 text-base font-semibold text-gray-900 md:table-cell md:w-[18%] md:px-4 md:py-3 md:align-top md:text-sm">“{o.says}”</th>
                  <td className="block pb-2 text-gray-600 md:table-cell md:w-[20%] md:px-4 md:py-3 md:align-top">
                    <span className="font-semibold text-gray-700 md:hidden">Means: </span>{o.means}
                  </td>
                  <td className="block pb-2 text-gray-700 md:table-cell md:w-[22%] md:px-4 md:py-3 md:align-top">
                    <span className="font-semibold md:hidden">Ask first: </span>{o.askFirst ? `“${o.askFirst}”` : 'Answer straight away.'}
                  </td>
                  <td className="block md:table-cell md:px-4 md:py-3 md:align-top">
                    <span className="block rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900">{o.answer}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="conversations" intro="Real situations from our business. Customer on the left, us on the right. Names are examples.">
        <div className="grid gap-4 lg:grid-cols-2">
          {CONVERSATIONS.map((c) => (
            <article key={c.id} aria-labelledby={`chat-${c.id}`} className="flex flex-col rounded-xl border border-gray-200 bg-white">
              <div className="border-b border-gray-200 px-4 py-3">
                <h3 id={`chat-${c.id}`} className="text-sm font-semibold text-gray-900">{c.title}</h3>
                <p className="text-xs text-gray-500">{c.setting}</p>
              </div>
              <ol className="flex-1 space-y-2 bg-gray-50 px-3 py-4">
                {c.lines.map((l, i) => (
                  <li key={i} className={`flex ${l.from === 'us' ? 'justify-end' : 'justify-start'}`}>
                    <p className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${l.from === 'us' ? 'rounded-br-sm bg-emerald-100 text-emerald-900' : 'rounded-bl-sm border border-gray-200 bg-white text-gray-800'}`}>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide opacity-80">{l.from === 'us' ? 'Us' : 'Customer'}</span>
                      {l.text}
                    </p>
                  </li>
                ))}
              </ol>
              <p className="border-t border-gray-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <span className="font-semibold">What to learn: </span>{c.lesson}
              </p>
            </article>
          ))}
        </div>
      </Section>

      <Section id="follow-up" intro="Most customers do not buy in the first chat. Follow up on these days, and always bring something useful. (“Follow-up” means contacting them again.)">
        <h3 className="text-sm font-semibold text-gray-900">Before they buy</h3>
        <Timeline steps={FOLLOW_UP} label="Follow-up before the sale" />
        <h3 className="pt-2 text-sm font-semibold text-gray-900">After they buy</h3>
        <Timeline steps={AFTER_SALE} label="Follow-up after the sale" />
      </Section>

      <Section id="buyers" intro="A car owner and a workshop want different things. Find out which one you are talking to.">
        <div className="grid gap-3 md:grid-cols-2">
          {BUYERS.map((b) => (
            <div key={b.name} className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="text-base font-semibold text-gray-900">{b.name}</h3>
              <p className="text-sm text-gray-600">{b.who}</p>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">They care about</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {b.cares.map((c) => <li key={c} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800">{c}</li>)}
              </ul>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">How to sell</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-gray-700">
                {b.how.map((h) => <li key={h}>{h}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </Section>

      <Section id="etiquette" intro="Good manners on WhatsApp and on the phone. Customers remember how we made them feel.">
        <div className="grid gap-3 md:grid-cols-3">
          {ETIQUETTE.map((g, i) => {
            const Icon = ETIQUETTE_ICONS[i] ?? MessageCircle;
            return (
              <div key={g.title} className="rounded-xl border border-gray-200 bg-white p-4">
                <h3 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                  <Icon className="h-4 w-4 text-blue-700" aria-hidden="true" /> {g.title}
                </h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-700">
                  {g.points.map((p) => <li key={p}>{p}</li>)}
                </ul>
              </div>
            );
          })}
        </div>
      </Section>

      <Section id="facts" intro="What we really offer. Use these words — and never promise more.">
        <div className="grid gap-3 lg:grid-cols-3">
          <dl className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 bg-white lg:col-span-2">
            {FACTS.map((f) => (
              <div key={f.topic} className="px-4 py-3 sm:grid sm:grid-cols-3 sm:gap-4">
                <dt className="text-sm font-semibold text-gray-900">{f.topic}</dt>
                <dd className="text-sm text-gray-700 sm:col-span-2">{f.say}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-xl border border-red-200 bg-red-50 p-4">
            <h3 className="flex items-center gap-2 text-base font-semibold text-red-900">
              <Ban className="h-4 w-4" aria-hidden="true" /> Never say
            </h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-900">
              {NEVER_SAY.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { href: '/team/sales/new', label: 'New quotation' },
            { href: '/team/sales/quotations', label: 'Quotations' },
            { href: '/team/help', label: 'Panel help' },
          ].map((l) => (
            <Link key={l.href} href={l.href} className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100">
              {l.label} <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </Section>

      <Section id="words" intro="Sales words you will hear, in plain English.">
        <dl className="grid gap-x-6 gap-y-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2">
          {GLOSSARY.map((t) => (
            <div key={t.word}>
              <dt className="text-sm font-semibold text-gray-900">{t.word}</dt>
              <dd className="text-sm text-gray-600">{t.meaning}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="evidence" intro="This playbook is built on research, not opinion. Here is what the studies found.">
        <ul className="space-y-2">
          {EVIDENCE.map((e) => (
            <li key={e.finding} className="rounded-xl border border-gray-200 bg-white px-4 py-3">
              <p className="text-sm text-gray-800">{e.finding}</p>
              <p className="mt-1 text-xs text-gray-500">Source: {e.source}</p>
            </li>
          ))}
        </ul>
        <p className="text-sm text-gray-500">{EVIDENCE_NOTE}</p>
      </Section>

      <p className="text-sm text-gray-500">
        Not sure what to say to a customer? Ask in <Link href="/team/chat" className="font-medium text-blue-700 hover:underline">Team chat</Link> — your team head will help.
      </p>
    </div>
  );
}
