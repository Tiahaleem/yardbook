'use client';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Dialog } from '@/components/ui';
import { guide, type Guide } from '@/lib/help';

/** Turns "Press **Save**." into text with the button name in bold. */
export function Words({ text }: { text: string }) {
  return <>{text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>))}</>;
}

export function GuideSteps({ g, base }: { g: Guide; base: string }) {
  return (
    <div className="guide">
      {g.intro && <p className="muted"><Words text={g.intro} /></p>}
      <ol className="guide-steps">
        {g.steps.map((s, i) => <li key={i}><span className="n" aria-hidden="true">{i + 1}</span><span><Words text={s} /></span></li>)}
      </ol>
      {g.tip && <p className="note"><Words text={g.tip} /></p>}
      {g.open && <Link className="button soft" href={`${base}${g.open.href}`}>{g.open.label}</Link>}
    </div>
  );
}

/** The small "How do I…?" link on a screen. It opens the steps for that screen, without leaving it. */
export function HowTo({ topic, label }: { topic: string; label?: string }) {
  const { company, me } = useCompany();
  const [open, setOpen] = useState(false);
  const g = guide(topic);
  if (!g || (g.roles && !g.roles.includes(me.role))) return null;
  const base = `/c/${company.id}`;
  return (
    <>
      <button type="button" className="how-to no-print" onClick={() => setOpen(true)}>
        <span aria-hidden="true">?</span>{label ?? `How do I ${g.title.charAt(0).toLowerCase()}${g.title.slice(1)}?`}
      </button>
      {open && (
        <Dialog title={g.title} onClose={() => setOpen(false)}>
          <GuideSteps g={{ ...g, open: undefined }} base={base} />
          <Link className="small" href={`${base}/help?topic=${g.id}`} onClick={() => setOpen(false)}>All help topics</Link>
          <button type="button" className="button second" onClick={() => setOpen(false)}>Got it</button>
        </Dialog>
      )}
    </>
  );
}
