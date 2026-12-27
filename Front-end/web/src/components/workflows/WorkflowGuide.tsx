'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Ban, Clock, CornerDownRight, Lightbulb, MousePointerClick, ShieldCheck, Split, UserCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { DailyTargets, PointsRules } from '@/components/staff/playbook/LivePlaybook';
import type { NoteKind, Step, Workflow } from '@/lib/workflows/types';
import { WORKFLOW_ICONS } from './icons';
import './workflows.css';

/** `**Take lead**` → the words as they look on the screen. */
export function withButtons(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2
    ? <strong key={i} className="whitespace-normal rounded-md border border-gray-300 bg-gray-50 px-1.5 py-px font-semibold text-gray-900">{part}</strong>
    : part));
}

const NOTE: Record<NoteKind, { label: string; icon: LucideIcon; tone: string }> = {
  rule: { label: 'Rule', icon: ShieldCheck, tone: 'bg-amber-50 text-amber-900' },
  approval: { label: 'Approval', icon: UserCheck, tone: 'bg-sky-50 text-sky-900' },
  time: { label: 'Time limit', icon: Clock, tone: 'bg-red-50 text-red-900' },
  stop: { label: 'Not allowed', icon: Ban, tone: 'bg-gray-100 text-gray-800' },
  tip: { label: 'Tip', icon: Lightbulb, tone: 'bg-blue-50 text-blue-900' },
};

type Turn = 'right' | 'left' | 'down';
/** Where step `i` sits when the steps snake `cols` to a row, and which way its arrow points. */
export function place(i: number, cols: number): { col: number; row: number; turn: Turn } {
  const row = Math.floor(i / cols);
  const along = i % cols;
  const back = row % 2 === 1;
  return { col: back ? cols - along : along + 1, row: row + 1, turn: along === cols - 1 ? 'down' : back ? 'left' : 'right' };
}

/** A small drawing of the screen, so people know what they are looking for. Not a real screenshot. */
function MiniScreen({ title, items }: NonNullable<Step['screen']>) {
  return (
    <figure className="overflow-hidden rounded-xl border border-gray-300 bg-white">
      <div className="flex items-center gap-1.5 border-b border-gray-200 bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-800">
        <span aria-hidden="true" className="flex gap-1"><i className="h-2 w-2 rounded-full bg-gray-300" /><i className="h-2 w-2 rounded-full bg-gray-300" /></span>
        {title}
      </div>
      <ul className="flex flex-wrap gap-2 p-3">
        {items.map((raw) => {
          const press = raw.startsWith('*');
          return (
            <li key={raw} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[13px] font-medium ${press ? 'border-blue-700 bg-blue-600 text-white ring-3 ring-blue-200' : 'border-gray-200 bg-white text-gray-700'}`}>
              {raw.replace(/^\*/, '')}
              {press && <><MousePointerClick className="h-4 w-4" aria-hidden="true" /><span className="sr-only">(press this)</span></>}
            </li>
          );
        })}
      </ul>
      <figcaption className="border-t border-gray-100 px-3 py-1.5 text-xs text-gray-500">A drawing of the screen. The green one is what you press.</figcaption>
    </figure>
  );
}

function StepDetail({ step, n, total, onGo }: { step: Step; n: number; total: number; onGo: (i: number) => void }) {
  const hasSide = !!(step.screen || step.notes?.length || step.live);
  return (
    <div className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-6">
      <div className={hasSide ? 'grid gap-5 md:grid-cols-2 md:gap-8' : undefined}>
        <div>
          <p className="text-[13px] font-semibold text-blue-700">Step {n} of {total}{step.by ? ` · ${step.by} does this` : ''}</p>
          <h2 className="text-lg font-bold text-gray-900">{step.title}</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-relaxed text-gray-800 marker:font-semibold marker:text-blue-700">
            {step.do.map((line) => <li key={line}>{withButtons(line)}</li>)}
          </ol>
          {step.choices && (
            <div className="mt-4">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900"><Split className="h-4 w-4 text-blue-700" aria-hidden="true" /> It depends</p>
              <ul className="mt-2 space-y-2">
                {step.choices.map((c) => (
                  <li key={c.when} className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800">
                    <span className="font-semibold text-gray-900">{withButtons(c.when)}</span>
                    <span className="mt-1 flex gap-1.5"><CornerDownRight className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" /><span>{withButtons(c.then)}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {step.link && (
            <Link href={step.link.href} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700">
              Open {step.link.label} <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}
        </div>
        {hasSide && (
          <div className="space-y-3">
            {step.screen && <MiniScreen {...step.screen} />}
            {step.live === 'targets' && <DailyTargets />}
            {step.live === 'points' && <PointsRules />}
            {step.notes?.map((note) => {
              const { label, icon: Icon, tone } = NOTE[note.kind];
              return (
                <p key={note.text} className={`flex gap-2.5 rounded-xl px-3.5 py-3 text-sm leading-relaxed ${tone}`}>
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span><b className="font-semibold">{label}.</b> {withButtons(note.text)}</span>
                </p>
              );
            })}
          </div>
        )}
      </div>
      <div className="mt-5 flex justify-between gap-3 border-t border-gray-100 pt-4">
        <button type="button" disabled={n === 1} onClick={() => onGo(n - 2)} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:invisible">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Step before
        </button>
        <button type="button" disabled={n === total} onClick={() => onGo(n)} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:invisible">
          Next step <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * One guide: numbered steps joined by arrows; the open step's details sit under the map
 * (under the step itself on a phone). The details come straight after their step in the
 * page order, so a keyboard or screen reader goes from a step into what it says.
 */
export default function WorkflowGuide({ workflow, base }: { workflow: Workflow; base: string }) {
  const { steps } = workflow;
  const [open, setOpen] = useState(0);
  const moved = useRef(false);
  const detail = useRef<HTMLDivElement>(null);
  const nodes = useRef<(HTMLButtonElement | null)[]>([]);

  const go = (i: number, focus = false) => {
    moved.current = true;
    setOpen(i);
    // Next / Before replace the button that was pressed, so the focus moves to the step itself.
    if (focus) nodes.current[i]?.focus({ preventScroll: true });
  };
  // Never on first paint: only after the person picked a step, and only if it is out of view.
  useEffect(() => {
    if (!moved.current) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    detail.current?.scrollIntoView?.({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [open]);

  return (
    <div className="max-w-6xl">
      <Link href={base} className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All workflows</Link>
      <h1 className="mt-2 text-2xl font-bold text-gray-900">{workflow.title}</h1>
      <p className="mb-7 mt-1 max-w-2xl text-sm text-gray-600">{workflow.summary} Press a step to see how.</p>

      <div className="wf-box">
        <ol className="wf-flow" aria-label={`Steps: ${workflow.title}`}>
          {steps.map((s, i) => {
            const [p3, p4] = [place(i, 3), place(i, 4)];
            const Icon = WORKFLOW_ICONS[s.icon];
            const isOpen = i === open;
            const last = i === steps.length - 1;
            const vars = {
              '--c3': p3.col, '--r3': p3.row, '--c4': p4.col, '--r4': p4.row,
              '--d3': Math.ceil(steps.length / 3) + 1, '--d4': Math.ceil(steps.length / 4) + 1,
            } as CSSProperties;
            return (
              <li key={s.title} className="contents">
                <div className="wf-node" style={vars} data-d3={p3.turn} data-d4={p4.turn} data-open={isOpen}>
                  <button
                    ref={(el) => { nodes.current[i] = el; }}
                    type="button" onClick={() => go(i)} aria-expanded={isOpen} aria-controls={isOpen ? 'wf-detail' : undefined}
                    className={`flex h-full w-full items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition-[border-color,background-color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${isOpen ? 'border-blue-600 bg-blue-50 shadow-md' : s.by ? 'border-dashed border-gray-300 bg-gray-50 hover:border-blue-500' : 'border-gray-200 bg-white hover:border-blue-500'}`}
                  >
                    <span className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${isOpen ? 'bg-blue-600 text-white' : s.by ? 'bg-gray-200 text-gray-700' : 'bg-blue-100 text-blue-800'}`}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      <span className="absolute -left-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-900 px-1 text-[11px] font-bold text-white">{i + 1}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold leading-snug text-gray-900">{s.title}</span>
                      {s.by && <span className="mt-0.5 block text-xs font-medium text-gray-600">{s.by}</span>}
                      {s.choices && <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-blue-700"><Split className="h-3 w-3" aria-hidden="true" /> {s.choices.length} ways to go</span>}
                    </span>
                  </button>
                  {!last && <span className="wf-arrow" aria-hidden="true" />}
                </div>
                {isOpen && (
                  <div ref={detail} id="wf-detail" role="region" aria-label={`Step ${i + 1}: ${s.title}`} className="wf-detail scroll-my-20" style={vars}>
                    <StepDetail step={s} n={i + 1} total={steps.length} onGo={(to) => go(to, true)} />
                    {!last && <span className="wf-arrow" aria-hidden="true" />}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
