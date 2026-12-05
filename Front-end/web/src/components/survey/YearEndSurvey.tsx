'use client';

/**
 * Year-End 2026 staff survey — a "Wrapped"-style story: one full-screen card per
 * question, story bars across the top, each person's chapter opening with their
 * photo. Light, bright, on-brand (the owner rejects dark designs).
 *
 * ANONYMOUS: no login is read, nothing about the person is sent. The only extra
 * value is a random token this phone makes for itself, so one phone sends once.
 * The root carries `data-private` (LogRocket) and `ph-no-capture` (PostHog) in
 * case a recorder started on another page before the visitor came here; on a
 * direct visit the recorders never start (components/survey/surveyPath.ts).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import apiClient from '@/lib/api';
import { httpStatusOf } from '@/lib/reportClientError';
import {
  CHAPTERS,
  DONE_THEME,
  FREQUENCIES,
  INTRO_PARAGRAPHS,
  INTRO_TITLE,
  STEPS,
  SURVEY_ENDPOINT,
  SURVEY_PEOPLE,
  TEXT_MAX,
  emptyAnswers,
  firstMissing,
  isAnswered,
  nextIndex,
  prevIndex,
  themeFor,
  toPayload,
  type Answers,
  type PersonKey,
  type Step,
  type Theme,
} from './surveyContent';

const DRAFT_KEY = 'ye2026.draft';
const DONE_KEY = 'ye2026.done';
const TOKEN_KEY = 'ye2026.device';
const AUTO_ADVANCE_MS = 420;

type SendState = 'idle' | 'sending' | 'error';

function readJSON<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function deviceToken(): string {
  try {
    const existing = window.localStorage.getItem(TOKEN_KEY);
    if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
  } catch {
    /* private mode: a fresh token each time is fine */
  }
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  const t = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    window.localStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* ignore */
  }
  return t;
}

const personOf = (key: string) => SURVEY_PEOPLE.find((p) => p.key === key);

export default function YearEndSurvey() {
  const reduce = useReducedMotion();
  const [ready, setReady] = useState(false);
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState(1);
  const [answers, setAnswers] = useState<Answers>(emptyAnswers);
  const [done, setDone] = useState<'fresh' | 'already' | null>(null);
  const [send, setSend] = useState<SendState>('idle');
  const [sendError, setSendError] = useState('');
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Restore a half-finished survey (kept on this phone only) or the "already sent" state.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(DONE_KEY) === '1') setDone('already');
    } catch {
      /* ignore */
    }
    const draft = readJSON<{ index: number; answers: Answers }>(DRAFT_KEY);
    if (draft && draft.answers?.company && draft.answers?.people) {
      setAnswers({ ...emptyAnswers(), ...draft.answers, people: { ...emptyAnswers().people, ...draft.answers.people } });
      if (Number.isInteger(draft.index) && draft.index >= 0 && draft.index < STEPS.length) setIndex(draft.index);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || done) return;
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ index, answers }));
    } catch {
      /* storage full / private mode — the survey still works, just not resumable */
    }
  }, [ready, done, index, answers]);

  useEffect(() => () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
  }, []);

  const step = STEPS[index];
  const theme: Theme = done ? DONE_THEME : themeFor(step);

  const go = (to: number) => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    setDir(to >= index ? 1 : -1);
    setIndex(to);
  };
  const next = (a: Answers = answers) => go(nextIndex(index, a));
  const back = () => go(prevIndex(index, answers));

  /** Save an answer, then glide to the next card (tap-to-answer, like a story). */
  const answerAndAdvance = (update: (a: Answers) => Answers) => {
    const updated = update(answers);
    setAnswers(updated);
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    const from = index;
    advanceTimer.current = setTimeout(() => {
      setDir(1);
      setIndex(nextIndex(from, updated));
    }, reduce ? 0 : AUTO_ADVANCE_MS);
  };

  const setCompany = (field: keyof Answers['company'], value: number | string) =>
    setAnswers((a) => ({ ...a, company: { ...a.company, [field]: value } }));
  const setPerson = (key: PersonKey, field: keyof Answers['people'][PersonKey], value: number | string) =>
    setAnswers((a) => ({ ...a, people: { ...a.people, [key]: { ...a.people[key], [field]: value } } }));

  const submit = async () => {
    const missing = firstMissing(answers);
    if (missing !== -1) {
      go(missing);
      return;
    }
    setSend('sending');
    setSendError('');
    try {
      await apiClient.post(SURVEY_ENDPOINT, toPayload(answers, deviceToken()));
      finish();
    } catch (err) {
      const status = httpStatusOf(err);
      if (status === 409) {
        finish(); // this phone's reply is already in (e.g. a retried send)
        return;
      }
      setSend('error');
      setSendError(
        status === 429
          ? 'Lots of replies from this network right now. Please wait a few minutes and tap Send again.'
          : status === 400
            ? 'Something in the answers didn’t go through. Please check them and try again.'
            : 'Couldn’t send. Check your internet and tap Send again — your answers are saved on this phone.',
      );
    }
  };

  const finish = () => {
    try {
      window.localStorage.setItem(DONE_KEY, '1');
      window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
    setSend('idle');
    setDone('fresh');
  };

  const activeChapter = done ? null : step.chapter;

  return (
    <div
      data-private
      className="ph-no-capture fixed inset-0 z-[300] overflow-hidden text-[#111827]"
      style={{
        background: `linear-gradient(160deg, ${theme.from} 0%, ${theme.to} 70%)`,
        transition: 'background 600ms ease',
        fontFamily: 'var(--font-dm-sans), system-ui, sans-serif',
      }}
    >
      <Blobs theme={theme} reduce={!!reduce} />

      <div className="relative mx-auto flex h-full w-full max-w-[560px] flex-col px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-[max(env(safe-area-inset-top),14px)]">
        {!done && step.kind !== 'intro' && (
          <StoryBars index={index} active={activeChapter} accent={theme.accent} answers={answers} />
        )}

        <div className="relative flex-1 min-h-0">
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.div
              key={done ? `done-${done}` : step.id}
              custom={dir}
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: dir * 60, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, x: dir * -60, scale: 0.98 }}
              transition={{ duration: reduce ? 0.15 : 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 flex flex-col overflow-y-auto"
            >
              {!ready ? null : done ? (
                <DoneCard already={done === 'already'} reduce={!!reduce} />
              ) : (
                <StepCard
                  step={step}
                  answers={answers}
                  theme={theme}
                  reduce={!!reduce}
                  onNext={() => next()}
                  onBack={back}
                  onAnswer={answerAndAdvance}
                  setCompany={setCompany}
                  setPerson={setPerson}
                  onSubmit={submit}
                  send={send}
                  sendError={sendError}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

// ── Chrome ───────────────────────────────────────────────────────────────────

function Blobs({ theme, reduce }: { theme: Theme; reduce: boolean }) {
  const float = (d: number) =>
    reduce ? {} : { animate: { y: [0, -18, 0], x: [0, 10, 0] }, transition: { duration: d, repeat: Infinity, ease: 'easeInOut' as const } };
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <motion.div
        {...float(9)}
        className="absolute -right-24 -top-24 h-72 w-72 rounded-full blur-3xl"
        style={{ background: theme.soft, opacity: 0.9, transition: 'background 600ms ease' }}
      />
      <motion.div
        {...float(12)}
        className="absolute -bottom-28 -left-20 h-80 w-80 rounded-full blur-3xl"
        style={{ background: theme.soft, opacity: 0.7, transition: 'background 600ms ease' }}
      />
    </div>
  );
}

function StoryBars({ index, active, accent, answers }: { index: number; active: string | null; accent: string; answers: Answers }) {
  return (
    <div className="mb-3" aria-label="Progress">
      <div className="flex gap-1.5">
        {CHAPTERS.map((c) => {
          const steps = STEPS.map((s, i) => ({ s, i })).filter(({ s }) => s.chapter === c.key);
          const first = steps[0].i;
          const last = steps[steps.length - 1].i;
          const skipped = c.key !== 'company' && answers.people[c.key as PersonKey].frequency === 'never';
          let fill = 0;
          if (index > last || (skipped && index > first + 1)) fill = 1;
          else if (index >= first) fill = (index - first + 1) / steps.length;
          return (
            <div key={c.key} className="flex-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-black/10">
                <motion.div
                  className="h-full rounded-full"
                  style={{ background: accent }}
                  initial={false}
                  animate={{ width: `${Math.round(fill * 100)}%` }}
                  transition={{ duration: 0.4 }}
                />
              </div>
              <div
                className={`mt-1 truncate text-center text-[10.5px] font-semibold uppercase tracking-wider ${active === c.key ? '' : 'opacity-40'}`}
                style={{ color: active === c.key ? accent : undefined }}
              >
                {c.label}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const display = { fontFamily: 'var(--font-montserrat), var(--font-dm-sans), sans-serif' };

function Kicker({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <div className="mb-3 text-[12px] font-bold uppercase tracking-[0.18em]" style={{ color }}>
      {children}
    </div>
  );
}

function Question({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-[28px] font-extrabold leading-[1.12] tracking-tight sm:text-[34px]" style={display}>
      {children}
    </h2>
  );
}

function NavRow({
  onBack,
  onNext,
  nextLabel = 'Next',
  canNext = true,
  accent,
  hideNext = false,
}: {
  onBack?: () => void;
  onNext?: () => void;
  nextLabel?: string;
  canNext?: boolean;
  accent: string;
  hideNext?: boolean;
}) {
  return (
    <div className="mt-auto flex items-center gap-3 pt-6">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="h-12 rounded-full bg-white/80 px-5 text-[15px] font-semibold text-[#374151] shadow-sm ring-1 ring-black/5 backdrop-blur transition active:scale-95"
        >
          ← Back
        </button>
      )}
      {!hideNext && (
        <button
          type="button"
          onClick={onNext}
          disabled={!canNext}
          className="h-12 flex-1 rounded-full text-[16px] font-bold text-white shadow-lg transition active:scale-[0.98] disabled:opacity-35 disabled:shadow-none"
          style={{ background: accent, boxShadow: canNext ? `0 10px 24px -10px ${accent}` : undefined }}
        >
          {nextLabel}
        </button>
      )}
    </div>
  );
}

// ── Cards ────────────────────────────────────────────────────────────────────

interface StepCardProps {
  step: Step;
  answers: Answers;
  theme: Theme;
  reduce: boolean;
  onNext: () => void;
  onBack: () => void;
  onAnswer: (update: (a: Answers) => Answers) => void;
  setCompany: (field: keyof Answers['company'], value: number | string) => void;
  setPerson: (key: PersonKey, field: keyof Answers['people'][PersonKey], value: number | string) => void;
  onSubmit: () => void;
  send: SendState;
  sendError: string;
}

function StepCard(props: StepCardProps) {
  const { step, answers, theme, reduce, onNext, onBack, onAnswer } = props;
  const accent = theme.accent;

  if (step.kind === 'intro') return <IntroCard onStart={onNext} reduce={reduce} />;
  if (step.kind === 'person') return <PersonCard personKey={step.chapter} theme={theme} reduce={reduce} onNext={onNext} onBack={onBack} />;
  if (step.kind === 'review') return <ReviewCard {...props} />;

  const person = personOf(step.chapter);
  const kicker = person ? (
    <div className="mb-4 flex items-center gap-3">
      <div className="relative h-12 w-12 overflow-hidden rounded-full bg-white shadow-md ring-2" style={{ ['--tw-ring-color' as string]: accent }}>
        <Image src={person.photo} alt="" fill sizes="48px" className="object-cover object-[50%_22%] scale-[1.9] origin-[50%_28%]" />
      </div>
      <div className="text-[12px] font-bold uppercase tracking-[0.18em]" style={{ color: accent }}>
        About {person.name}
      </div>
    </div>
  ) : (
    <Kicker color={accent}>The company</Kicker>
  );

  if (step.kind === 'stars') {
    const value = answers.company.overall;
    return (
      <div className="flex min-h-full flex-col pt-6">
        {kicker}
        <Question>{step.question}</Question>
        <div className="mt-10 flex justify-between gap-1" role="radiogroup" aria-label={step.question}>
          {[1, 2, 3, 4, 5].map((n) => {
            const on = value !== undefined && n <= value;
            return (
              <motion.button
                key={n}
                type="button"
                role="radio"
                aria-checked={value === n}
                aria-label={`${n} star${n > 1 ? 's' : ''}`}
                whileTap={reduce ? undefined : { scale: 0.85 }}
                animate={on && !reduce ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                transition={{ duration: 0.3, delay: on ? (n - 1) * 0.04 : 0 }}
                onClick={() => onAnswer((a) => ({ ...a, company: { ...a.company, overall: n } }))}
                className="grid aspect-square flex-1 place-items-center rounded-2xl bg-white/80 shadow-sm ring-1 ring-black/5"
              >
                <svg viewBox="0 0 24 24" className="h-9 w-9 sm:h-11 sm:w-11" aria-hidden>
                  <path
                    d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z"
                    fill={on ? '#F5B301' : 'none'}
                    stroke={on ? '#E3A300' : '#C4C9D2'}
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                </svg>
              </motion.button>
            );
          })}
        </div>
        <div className="mt-3 flex justify-between text-[13px] font-medium text-[#6B7280]">
          <span>Tough year</span>
          <span>Amazing year</span>
        </div>
        <NavRow onBack={onBack} onNext={onNext} canNext={isAnswered(step, answers)} accent={accent} />
      </div>
    );
  }

  if (step.kind === 'scale') {
    const value = person ? answers.people[person.key][step.field as 'supportive' | 'reliable'] : answers.company.missionClarity;
    const pick = (n: number) =>
      onAnswer((a) =>
        person
          ? { ...a, people: { ...a.people, [person.key]: { ...a.people[person.key], [step.field]: n } } }
          : { ...a, company: { ...a.company, missionClarity: n } },
      );
    return (
      <div className="flex min-h-full flex-col pt-6">
        {kicker}
        <Question>{step.question}</Question>
        <div className="mt-10 grid grid-cols-5 gap-2" role="radiogroup" aria-label={step.question}>
          {[1, 2, 3, 4, 5].map((n) => {
            const on = value === n;
            return (
              <motion.button
                key={n}
                type="button"
                role="radio"
                aria-checked={on}
                whileTap={reduce ? undefined : { scale: 0.88 }}
                onClick={() => pick(n)}
                className="grid aspect-square place-items-center rounded-2xl text-[26px] font-extrabold shadow-sm ring-1 ring-black/5 transition-colors"
                style={{ ...display, background: on ? accent : 'rgba(255,255,255,0.85)', color: on ? '#fff' : '#111827' }}
              >
                {n}
              </motion.button>
            );
          })}
        </div>
        <div className="mt-3 flex justify-between text-[13px] font-medium text-[#6B7280]">
          <span>{step.labels[0]}</span>
          <span>{step.labels[1]}</span>
        </div>
        <NavRow onBack={onBack} onNext={onNext} canNext={isAnswered(step, answers)} accent={accent} />
      </div>
    );
  }

  if (step.kind === 'nps') {
    const value = answers.company.recommend;
    return (
      <div className="flex min-h-full flex-col pt-6">
        {kicker}
        <Question>{step.question}</Question>
        <div className="mt-9 grid grid-cols-6 gap-2 sm:grid-cols-11" role="radiogroup" aria-label={step.question}>
          {Array.from({ length: 11 }, (_, n) => {
            const on = value === n;
            return (
              <motion.button
                key={n}
                type="button"
                role="radio"
                aria-checked={on}
                whileTap={reduce ? undefined : { scale: 0.88 }}
                onClick={() => onAnswer((a) => ({ ...a, company: { ...a.company, recommend: n } }))}
                className="grid aspect-square place-items-center rounded-xl text-[19px] font-extrabold shadow-sm ring-1 ring-black/5 transition-colors"
                style={{ ...display, background: on ? accent : 'rgba(255,255,255,0.85)', color: on ? '#fff' : '#111827' }}
              >
                {n}
              </motion.button>
            );
          })}
        </div>
        <div className="mt-3 flex justify-between text-[13px] font-medium text-[#6B7280]">
          <span>0 · Not likely</span>
          <span>10 · Very likely</span>
        </div>
        <NavRow onBack={onBack} onNext={onNext} canNext={isAnswered(step, answers)} accent={accent} />
      </div>
    );
  }

  if (step.kind === 'frequency') {
    const value = answers.people[step.chapter].frequency;
    return (
      <div className="flex min-h-full flex-col pt-6">
        {kicker}
        <Question>{step.question}</Question>
        <div className="mt-8 grid grid-cols-2 gap-3" role="radiogroup" aria-label={step.question}>
          {FREQUENCIES.map((f) => {
            const on = value === f.value;
            return (
              <motion.button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={on}
                whileTap={reduce ? undefined : { scale: 0.94 }}
                onClick={() =>
                  onAnswer((a) => ({ ...a, people: { ...a.people, [step.chapter]: { ...a.people[step.chapter], frequency: f.value } } }))
                }
                className="flex h-24 flex-col items-center justify-center gap-1 rounded-2xl shadow-sm ring-1 ring-black/5 transition-colors"
                style={{ background: on ? accent : 'rgba(255,255,255,0.85)', color: on ? '#fff' : '#111827' }}
              >
                <span className="text-[26px]" aria-hidden>
                  {f.emoji}
                </span>
                <span className="text-[17px] font-bold" style={display}>
                  {f.label}
                </span>
              </motion.button>
            );
          })}
        </div>
        <p className="mt-4 text-[13.5px] text-[#6B7280]">Picked “Never”? We’ll skip straight to the next person.</p>
        <NavRow onBack={onBack} onNext={onNext} canNext={isAnswered(step, answers)} accent={accent} />
      </div>
    );
  }

  // Free text
  const value = person ? answers.people[person.key][step.field as 'best' | 'better'] : answers.company[step.field as 'best' | 'change'];
  const set = (v: string) =>
    person ? props.setPerson(person.key, step.field as 'best' | 'better', v) : props.setCompany(step.field as 'best' | 'change', v);
  return (
    <div className="flex min-h-full flex-col pt-6">
      {kicker}
      <Question>{step.question}</Question>
      <div className="mt-7 rounded-3xl bg-white/90 p-1 shadow-sm ring-1 ring-black/5 focus-within:ring-2" style={{ ['--tw-ring-color' as string]: accent }}>
        <textarea
          value={value}
          onChange={(e) => set(e.target.value.slice(0, TEXT_MAX))}
          placeholder={step.placeholder}
          rows={5}
          maxLength={TEXT_MAX}
          aria-label={step.question}
          className="block w-full resize-none rounded-[20px] bg-transparent p-4 text-[17px] leading-relaxed text-[#111827] outline-none placeholder:text-[#9CA3AF]"
        />
      </div>
      <div className="mt-2 flex justify-between text-[12.5px] text-[#6B7280]">
        <span>Optional · anonymous</span>
        {value.length > TEXT_MAX - 200 && <span>{TEXT_MAX - value.length} left</span>}
      </div>
      <NavRow onBack={onBack} onNext={onNext} nextLabel={value.trim() ? 'Next' : 'Skip'} accent={accent} />
    </div>
  );
}

function IntroCard({ onStart, reduce }: { onStart: () => void; reduce: boolean }) {
  const rise = (i: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.15 + i * 0.12, duration: 0.5 } };
  return (
    <div className="flex min-h-full flex-col pt-4">
      <motion.div {...rise(0)} className="mx-auto w-[220px] rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-black/5">
        <Image src="/images/survey/roavion-logo-dark.png" alt="Roavion, powered by Autobacs India" width={720} height={202} priority className="h-auto w-full" />
      </motion.div>
      <motion.h1 {...rise(1)} className="mt-8 text-[34px] font-extrabold leading-[1.08] tracking-tight sm:text-[40px]" style={display}>
        {INTRO_TITLE}
      </motion.h1>
      <div className="mt-5 space-y-3.5 text-[16.5px] leading-relaxed text-[#374151]">
        {INTRO_PARAGRAPHS.map((p, i) => (
          <motion.p key={p} {...rise(i + 2)}>
            {p}
          </motion.p>
        ))}
      </div>
      <motion.div {...rise(INTRO_PARAGRAPHS.length + 2)} className="mt-auto pt-8">
        <div className="mb-3 flex items-center justify-center gap-2 text-[12.5px] font-medium text-[#6B7280]">
          <span aria-hidden>🔒</span> No name, no email, no login
        </div>
        <button
          type="button"
          onClick={onStart}
          className="h-14 w-full rounded-full bg-[#3B9EE8] text-[17px] font-bold text-white shadow-[0_14px_30px_-12px_#3B9EE8] transition active:scale-[0.98]"
        >
          Let’s go →
        </button>
      </motion.div>
    </div>
  );
}

function PersonCard({
  personKey,
  theme,
  reduce,
  onNext,
  onBack,
}: {
  personKey: PersonKey;
  theme: Theme;
  reduce: boolean;
  onNext: () => void;
  onBack: () => void;
}) {
  const person = personOf(personKey)!;
  const n = SURVEY_PEOPLE.findIndex((p) => p.key === personKey) + 1;
  return (
    <div className="flex min-h-full flex-col items-center pt-2 text-center">
      <Kicker color={theme.accent}>
        Person {n} of {SURVEY_PEOPLE.length}
      </Kicker>
      <motion.div
        className="relative w-full max-w-[300px] flex-1 min-h-[220px]"
        initial={reduce ? false : { scale: 0.6, rotate: -8, opacity: 0, y: 30 }}
        animate={reduce ? undefined : { scale: 1, rotate: [-8, 4, -2, 0], opacity: 1, y: 0 }}
        // Springs accept only two keyframes, so the wobble (four) runs as a tween;
        // a spring with keyframes throws and leaves the whole card invisible.
        transition={{
          default: { type: 'spring', stiffness: 180, damping: 14, delay: 0.1 },
          rotate: { duration: 0.9, ease: 'easeOut', delay: 0.1 },
        }}
      >
        <div className="absolute inset-x-6 bottom-2 top-8 rounded-[40%] blur-2xl" style={{ background: theme.soft }} aria-hidden />
        <Image src={person.photo} alt={person.name} fill sizes="300px" priority className="object-contain mix-blend-multiply" />
      </motion.div>
      <motion.h2
        initial={reduce ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.35, duration: 0.45 }}
        className="mt-2 text-[52px] font-black leading-none tracking-tight"
        style={{ ...display, color: theme.accent }}
      >
        {person.name}
      </motion.h2>
      <motion.p
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.55 }}
        className="mt-3 text-[16px] text-[#4B5563]"
      >
        Five quick questions. Be kind, be honest.
      </motion.p>
      <div className="w-full">
        <NavRow onBack={onBack} onNext={onNext} nextLabel={`Start with ${person.name} →`} accent={theme.accent} />
      </div>
    </div>
  );
}

function ReviewCard({ answers, theme, onBack, onSubmit, send, sendError }: StepCardProps) {
  const lines = useMemo(
    () =>
      SURVEY_PEOPLE.map((p) => {
        const a = answers.people[p.key];
        return { p, never: a.frequency === 'never' };
      }),
    [answers],
  );
  return (
    <div className="flex min-h-full flex-col pt-6">
      <Kicker color={theme.accent}>All done</Kicker>
      <Question>That’s everything. Ready to send?</Question>
      <p className="mt-3 text-[16px] leading-relaxed text-[#4B5563]">
        Your answers go in with no name, no email and no login. Nobody can tell who sent them.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <span className="rounded-full bg-white/90 px-3.5 py-1.5 text-[13.5px] font-semibold shadow-sm ring-1 ring-black/5">✓ Company</span>
        {lines.map(({ p, never }) => (
          <span key={p.key} className="rounded-full bg-white/90 px-3.5 py-1.5 text-[13.5px] font-semibold shadow-sm ring-1 ring-black/5">
            {never ? '–' : '✓'} {p.name}
            {never ? ' (skipped)' : ''}
          </span>
        ))}
      </div>
      {send === 'error' && (
        <div role="alert" className="mt-5 rounded-2xl bg-[#FEF2F2] p-4 text-[14.5px] font-medium text-[#B91C1C] ring-1 ring-[#FECACA]">
          {sendError}
        </div>
      )}
      <NavRow
        onBack={send === 'sending' ? undefined : onBack}
        onNext={onSubmit}
        canNext={send !== 'sending'}
        nextLabel={send === 'sending' ? 'Sending…' : 'Send my answers 🚀'}
        accent={theme.accent}
      />
    </div>
  );
}

const CONFETTI_COLORS = ['#3B9EE8', '#F5B301', '#0B7A3E', '#C2255C', '#5F3DC4', '#E07B00'];

function DoneCard({ already, reduce }: { already: boolean; reduce: boolean }) {
  const [pieces] = useState(() =>
    Array.from({ length: reduce || already ? 0 : 70 }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 0.6,
      dur: 2.4 + Math.random() * 1.8,
      rot: Math.random() * 720 - 360,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      w: 6 + Math.random() * 6,
      h: 10 + Math.random() * 8,
    })),
  );
  return (
    <div className="relative flex min-h-full flex-col items-center justify-center text-center">
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        {pieces.map((p, i) => (
          <motion.span
            key={i}
            className="absolute top-[-20px] block rounded-[2px]"
            style={{ left: `${p.left}%`, width: p.w, height: p.h, background: p.color }}
            initial={{ y: -20, rotate: 0, opacity: 1 }}
            animate={{ y: '110vh', rotate: p.rot, opacity: [1, 1, 0.8] }}
            transition={{ duration: p.dur, delay: p.delay, ease: 'easeIn' }}
          />
        ))}
      </div>
      <motion.div
        initial={reduce ? false : { scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 12 }}
        className="text-[84px] leading-none"
        aria-hidden
      >
        🙏
      </motion.div>
      <h2 className="mt-6 text-[38px] font-black leading-[1.05] tracking-tight" style={display}>
        {already ? 'Already sent. Thank you!' : 'Thank you!'}
      </h2>
      <p className="mt-4 max-w-[380px] text-[17px] leading-relaxed text-[#4B5563]">
        {already
          ? 'Your answers from this phone are already in. There’s nothing more to do.'
          : 'Your answers are in, anonymously. Here’s to an even bigger 2027. 🚀'}
      </p>
      <div className="mt-10 w-[170px] rounded-2xl bg-white px-3 py-2.5 shadow-sm ring-1 ring-black/5">
        <Image src="/images/survey/roavion-logo-dark.png" alt="Roavion" width={720} height={202} className="h-auto w-full" />
      </div>
    </div>
  );
}
