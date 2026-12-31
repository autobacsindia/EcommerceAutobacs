'use client';

import { useState } from 'react';
import CompanyEventForm from './CompanyEventForm';
import type { Draft } from './QuickAdd';
import { HolidayPanel, HomeDayTab } from './HrForms';
import type { CompanyEvent, CompanyFeed, EventWrite, SharedCalendar } from './types';

const TABS = [['event', 'Meeting or event'], ['holiday', 'Holiday'], ['home', 'Work from home']] as const;

/** Create: an event for everyone who may add one; HR and admin also add holidays and home days here. */
export default function AddPopup({ day, time, draft, copyOf, you, calendars, onSaved, onHrSaved, onDirty, onClose }: {
  day: string; time?: string; draft?: Draft; copyOf?: CompanyEvent; you: CompanyFeed['you']; calendars?: SharedCalendar[];
  onSaved: (res: EventWrite) => void; onHrSaved: (text: string) => void; onDirty: () => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('event');
  return (
    <div className="space-y-4">
      {you.hr && !copyOf && (
        <div role="group" aria-label="What to add" className="flex flex-wrap rounded-lg border border-gray-300 bg-white p-0.5">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}
              className="min-h-9 flex-1 whitespace-nowrap rounded-md px-3 text-sm font-medium text-gray-700 aria-pressed:bg-[#0a6b3b] aria-pressed:text-[#ffffff]">{key === 'event' && you.role === 'hr' ? 'Event' : label}</button>
          ))}
        </div>
      )}
      {tab === 'event' ? <CompanyEventForm day={day} time={time} draft={draft} copyOf={copyOf} you={you} calendars={calendars} onSaved={onSaved} onDirty={onDirty} onCancel={onClose} />
        : tab === 'holiday' ? <HolidayPanel day={day} onSaved={onHrSaved} onDirty={onDirty} onClose={onClose} />
          : <HomeDayTab day={day} onSaved={onHrSaved} onDirty={onDirty} onClose={onClose} />}
    </div>
  );
}
