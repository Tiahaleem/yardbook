'use client';
import Link from 'next/link';
import { PracticeBanner } from '@/components/getting-started';
import { PlanChip } from '@/components/plan-reminders';
import { ThemeSwitch } from '@/components/theme';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Bell, useBell } from '@/components/bell';
import { Search } from '@/components/search';
import { setOrderLetters } from '@/lib/orders';
import { CompanyProvider, useCompany, type CompanyView } from '@/components/company-context';
import { Icon, type IconName } from '@/components/icons';
import { Brand, Loading, PublicPage } from '@/components/ui';
import { InstallButton } from '@/components/app-install';
import { forgetCompany, rememberCompany } from '@/lib/app-install';
import { login, roleName, useLoad, type Role } from '@/lib/client';

interface Item { href?: string; name: string; icon: IconName; show: boolean; group?: 'company'; count?: number; countLabel?: string }

/** The pages in the menu. Ones without an address are coming in a later stage and show "Soon". */
function menuItems(base: string, role: Role, waiting: number, way: number, board: { on: boolean; urgent: number }, practice: boolean, goalsForStaff: boolean): Item[] {
  return [
    { href: base, name: 'Dashboard', icon: 'home', show: true },
    { href: `${base}/orders`, name: 'Orders', icon: 'orders', show: true, count: role === 'OWNER' ? waiting : 0, countLabel: 'waiting for approval' },
    // The order board is optional. When it is off, the owner and managers still see it, to switch it on.
    { href: `${base}/board`, name: 'Order board', icon: 'board', show: board.on || role !== 'SALES', count: board.on ? board.urgent : 0, countLabel: 'urgent' },
    { href: `${base}/products`, name: 'Products', icon: 'products', show: true },
    { href: `${base}/customers`, name: 'Customers', icon: 'customers', show: true },
    { href: `${base}/payments`, name: 'Payments', icon: 'payments', show: true },
    { href: `${base}/deliveries`, name: 'Deliveries', icon: 'deliveries', show: true, count: way, countLabel: 'on the way' },
    { href: `${base}/reports`, name: 'Reports', icon: 'reports', show: role !== 'SALES' },
    { href: `${base}/goals`, name: 'Goals', icon: 'goal', show: role !== 'SALES' || goalsForStaff },
    { href: `${base}/staff`, name: 'Staff', icon: 'staff', show: role === 'OWNER', group: 'company' },
    { href: `${base}/history`, name: 'History', icon: 'history', show: role !== 'SALES', group: 'company' },
    { href: `${base}/settings/billing`, name: 'Plan & billing', icon: 'plan', show: role === 'OWNER' && !practice, group: 'company' },
    { href: `${base}/settings`, name: 'Settings', icon: 'settings', show: role === 'OWNER', group: 'company' },
    { href: `${base}/help`, name: 'Help', icon: 'help', show: true, group: 'company' },
  ].filter((i) => i.show) as Item[];
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

function AccountMenu({ name, role, label }: { name: string; role: Role; label: string }) {
  const path = usePathname();
  return (
    <details className="menu" key={path}>
      <summary aria-label={label}>{initials(name)}</summary>
      <div>
        <span className="who"><b>{name}</b><small>{roleName[role]}</small></span>
        <Link href="/companies?choose">Switch company</Link>
        <ThemeSwitch />
        <InstallButton />
        <button onClick={async () => { await login().signOut(); window.location.replace('/login'); }}>Log out</button>
      </div>
    </details>
  );
}

export default function CompanyLayout({ children }: { children: ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const path = usePathname();
  const router = useRouter();
  const { data, error, reload } = useLoad<CompanyView>(`/companies/${companyId}`);
  const bell = useBell(companyId);
  // Before anything shows, so every order number on every page uses this company's letters.
  if (data) setOrderLetters(data.company.orderPrefix);

  // Check again when the person comes back to this tab, in case their access changed.
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, [reload]);

  useEffect(() => { if (error?.status === 401) router.replace('/login'); }, [error, router]);
  // The app icon and its shortcuts open the company used last, unless access to it was removed.
  useEffect(() => { if (data?.company.id === companyId) rememberCompany(companyId); }, [data, companyId]);
  useEffect(() => { if (error?.status === 404) forgetCompany(companyId); }, [error, companyId]);

  if (error?.status === 404) {
    return <PublicPage title="You cannot open this company" lead="The link may be wrong, or your access was removed.">
      <Link className="button" href="/companies?choose">Go to my companies</Link></PublicPage>;
  }
  if (!data || data.company.id !== companyId) {
    return <PublicPage title="Opening your company"><Loading error={error?.status === 401 ? undefined : error} retry={reload} /></PublicPage>;
  }

  const base = `/c/${companyId}`;
  const items = menuItems(base, data.me.role, data.sales.waiting, data.deliveries.way, data.board, data.company.practice, data.company.goalForStaff);
  // The most exact match wins, so Plan & billing lights up on its page and Settings does not.
  const isOn = (href: string) => (href === base ? path === base
    : path.startsWith(href) && !items.some((i) => i.href && i.href !== href && i.href.startsWith(href) && path.startsWith(i.href)));
  // With the board on, it takes Products' place in the phone's bottom bar (Products moves under More).
  const phoneTabs = new Set(['Dashboard', 'Orders', data.board.on ? 'Order board' : 'Products', 'Customers']);
  const moreOn = path === `${base}/more` || items.some((i) => i.href && !phoneTabs.has(i.name) && isOn(i.href));
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  const link = (i: Item) => i.href ? (
    <Link key={i.name} href={i.href} aria-current={isOn(i.href) ? 'page' : undefined} className={phoneTabs.has(i.name) ? undefined : 'wide-only'}>
      <Icon name={i.icon} />{i.name === 'Dashboard' ? <><span className="phone-label">Home</span><span className="wide-label">Dashboard</span></>
        : i.name === 'Order board' ? <><span className="phone-label">Board</span><span className="wide-label">Order board</span></> : i.name}
      {!!i.count && <span className="count" aria-label={`${i.count} ${i.countLabel ?? ''}`}>{i.count}</span>}
    </Link>
  ) : (
    <span key={i.name} className="soon" aria-disabled="true"><Icon name={i.icon} />{i.name}<span className="soon-tag">Soon</span></span>
  );

  return (
    <CompanyProvider value={{ ...data, refresh: reload }}>
      <div className="shell">
        <div className="rail">
        <header className="side">
          <Brand />
          <Link className="switcher" href="/companies?choose" title="Switch company">
            <span className="badge" aria-hidden="true">{initials(data.company.name)}</span>
            <span style={{ minWidth: 0 }}><b>{data.company.name}</b><small>{data.me.name} · {roleName[data.me.role]}</small></span>
          </Link>
          <PlanChip className="side-chip" />
          <Search companyId={companyId} phone />
          <Bell state={bell} boardOn={data.board.on} className="side-bell" />
          <AccountMenu name={data.me.name} role={data.me.role} label="Your account" />
        </header>
        <nav className="nav" aria-label="Main">
          {items.filter((i) => !i.group).map(link)}
          <span className="group" aria-hidden="true">Company</span>
          {items.filter((i) => i.group).map(link)}
          <Link className="nav-more" href={`${base}/more`} aria-current={moreOn ? 'page' : undefined}><Icon name="more" />More</Link>
        </nav>
        </div>
        <div className="topbar">
          <span className="hello">{today}</span>
          <Search companyId={companyId} />
          <Bell state={bell} boardOn={data.board.on} />
          <AccountMenu name={data.me.name} role={data.me.role} label="Your account" />
        </div>
        <main className="page" key={companyId}><PlanBanner onDashboard={path === base} />{children}</main>
      </div>
    </CompanyProvider>
  );
}

/** A reminder near the end of the trial or paid time, and a clear notice once it has ended. */
function PlanBanner({ onDashboard }: { onDashboard: boolean }) {
  const { company, me, plan } = useCompany();
  if (plan.practice) return <PracticeBanner />;
  const owner = me.role === 'OWNER';
  // The owner's dashboard has its own, fuller plan bar.
  if (owner && onDashboard) return null;
  const link = owner ? <Link href={`/c/${company.id}/settings/billing`}>{plan.status === 'ENDED' ? 'Choose a plan' : 'See plans'}</Link> : null;
  if (plan.status === 'ENDED') {
    return <p className="plan-banner ended no-print"><b>Your plan has ended.</b> Your records are safe, but new orders and staff wait until {owner ? 'you choose a plan.' : 'the owner chooses a plan. Ask them to renew it.'} {link}</p>;
  }
  if (plan.daysLeft > (plan.status === 'TRIAL' ? 3 : 7) || !owner) return null;
  const when = plan.daysLeft <= 1 ? 'tomorrow' : `in ${plan.daysLeft} days`;
  return <p className="plan-banner no-print"><b>{plan.status === 'TRIAL' ? `Your free trial ends ${when}.` : `Your plan ends ${when}.`}</b> {plan.status === 'TRIAL' ? 'Choose a plan to keep taking orders.' : 'Pay again to keep going without a break.'} {link}</p>;
}
