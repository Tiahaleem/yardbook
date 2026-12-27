'use client';
import Link from 'next/link';
import { useCompany } from '@/components/company-context';
import { Icon, type IconName } from '@/components/icons';
import { login, roleName } from '@/lib/client';
import { PlanChip } from '@/components/plan-reminders';
import { ThemeSwitch } from '@/components/theme';
import { InstallButton } from '@/components/app-install';

/** The phone's "More" tab: every page that does not fit in the bottom bar. */
export default function MorePage() {
  const { company, me, board } = useCompany();
  const base = `/c/${company.id}`;
  const row = (name: string, icon: IconName, href?: string) => href ? (
    <Link key={name} className="more-row" href={href}><Icon name={icon} /><span>{name}</span><span aria-hidden="true">›</span></Link>
  ) : (
    <span key={name} className="more-row off"><Icon name={icon} /><span>{name}</span><span className="tag grey">Soon</span></span>
  );
  return (
    <>
      <h1>More</h1>
      <Link className="step" href="/companies?choose">
        <span className="badge" aria-hidden="true">{company.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')}</span>
        <span style={{ flex: 1 }}><b>{company.name}</b><small>{me.name} · {roleName[me.role]}</small></span>
        <span className="muted small">Switch</span>
      </Link>
      <PlanChip className="more-chip" />
      <nav className="card more" aria-label="Business">
        {/* With the board on, it sits in the bottom bar and Products comes here instead. */}
        {board.on ? row('Products', 'products', `${base}/products`) : me.role !== 'SALES' && row('Order board', 'board', `${base}/board`)}
        {row('Payments', 'payments', `${base}/payments`)}
        {row('Deliveries', 'deliveries', `${base}/deliveries`)}
        {me.role !== 'SALES' && row('Reports', 'reports', `${base}/reports`)}
        {(me.role !== 'SALES' || company.goalForStaff) && row('Goals', 'goal', `${base}/goals`)}
      </nav>
      <nav className="card more" aria-label="Company">
        {me.role === 'OWNER' && row('Staff', 'staff', `${base}/staff`)}
        {me.role !== 'SALES' && row('History', 'history', `${base}/history`)}
        {me.role === 'OWNER' && !company.practice && row('Plan & billing', 'plan', `${base}/settings/billing`)}
        {me.role === 'OWNER' && row('Settings', 'settings', `${base}/settings`)}
        {row('Help', 'help', `${base}/help`)}
        <InstallButton className="more-row" withIcon />
      </nav>
      <section className="card more-theme" aria-label="Appearance"><ThemeSwitch /></section>
      <button className="button second" style={{ color: 'var(--bad)' }} onClick={async () => { await login().signOut(); window.location.replace('/login'); }}>Log out</button>
    </>
  );
}
