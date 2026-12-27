'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '@/components/ui';
import { askToInstall, installOffer, isApple, isInstalled, isPhoneSize } from '@/lib/app-install';

const CARD_KEY = 'yb-install-card';

/** Whether Yardbook can be installed here, and how. Updates when the browser's offer arrives or the app gets installed. */
function useInstall() {
  const [state, setState] = useState({ ready: false, installed: false, canAsk: false, apple: false, phone: false });
  useEffect(() => {
    const read = () => setState({ ready: true, installed: isInstalled(), canAsk: !!installOffer(), apple: isApple(), phone: isPhoneSize() });
    read();
    const standalone = window.matchMedia('(display-mode: standalone)');
    const phone = window.matchMedia('(max-width: 899px)');
    window.addEventListener('yb-install-change', read);
    standalone.addEventListener('change', read);
    phone.addEventListener('change', read);
    return () => { window.removeEventListener('yb-install-change', read); standalone.removeEventListener('change', read); phone.removeEventListener('change', read); };
  }, []);
  return state;
}

const ShareIcon = () => (
  <svg aria-label="Share" role="img" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: '-3px' }}>
    <path d="M12 3v12M8 7l4-4 4 4M5 11v9h14v-9" />
  </svg>
);

/** Step-by-step for when the browser can't show its own install window. */
function Steps({ apple, phone }: { apple: boolean; phone: boolean }) {
  if (apple) {
    return (
      <ol className="install-steps">
        <li>Tap the <b>Share</b> button <ShareIcon /> in your browser.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>Tap <b>Add</b>. Yardbook is now on your home screen.</li>
      </ol>
    );
  }
  if (phone) {
    return (
      <ol className="install-steps">
        <li>Open your browser menu (the <b>⋮</b> at the top right).</li>
        <li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>
        <li>Tap <b>Install</b>. Yardbook is now on your home screen.</li>
      </ol>
    );
  }
  return (
    <ol className="install-steps">
      <li>In Chrome or Edge, click the <b>install</b> icon at the right end of the address bar.</li>
      <li>Or open the browser menu and choose <b>Install Yardbook</b>.</li>
      <li>Yardbook then opens in its own window, with an icon on your desktop.</li>
    </ol>
  );
}

/** A friendly card on the phone's dashboard: install with one tap, or "Not now" and it stays away. */
export function InstallCard() {
  const { ready, installed, canAsk, apple, phone } = useInstall();
  const [hidden, setHidden] = useState(true);
  useEffect(() => { try { setHidden(localStorage.getItem(CARD_KEY) === 'hidden'); } catch { setHidden(false); } }, []);
  const hide = () => { try { localStorage.setItem(CARD_KEY, 'hidden'); } catch { /* hidden for this visit */ } setHidden(true); };

  if (!ready || hidden || installed || !phone || !(canAsk || apple)) return null;
  return (
    <section className="card install-card" aria-label="Install the app">
      <img src="/icons/icon-192.png" alt="" width={52} height={52} />
      <div className="install-text">
        <h2>Add Yardbook to your home screen</h2>
        {apple ? <><p className="muted">Open it in one tap, full screen, like any other app:</p><Steps apple phone /></>
          : <p className="muted">Open it in one tap, full screen, like any other app.</p>}
        <div className="install-actions">
          {!apple && <button type="button" className="button" onClick={async () => { if (await askToInstall()) hide(); }}>Install</button>}
          <button type="button" className="button second" onClick={hide}>{apple ? 'Got it' : 'Not now'}</button>
        </div>
      </div>
    </section>
  );
}

/** "Install the app" in the menus. Hidden once Yardbook is installed. */
export function InstallButton({ className, withIcon }: { className?: string; withIcon?: boolean }) {
  const { ready, installed, canAsk, apple, phone } = useInstall();
  const [help, setHelp] = useState(false);
  if (!ready || installed) return null;
  return (
    <>
      <button type="button" className={className} onClick={async () => { if (canAsk) await askToInstall(); else setHelp(true); }}>
        {withIcon && <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 2h10v20H7zM11 18h2M12 6v7M9 10l3 3 3-3" /></svg>}
        <span>Install the app</span>
        {withIcon && <span aria-hidden="true">›</span>}
      </button>
      {help && createPortal(
        <Dialog title="Install Yardbook" onClose={() => setHelp(false)}>
          <p className="muted">Put Yardbook on your {phone || apple ? 'home screen' : 'computer'} and open it in one tap, like any other app.</p>
          <Steps apple={apple} phone={phone} />
          <form method="dialog"><button className="button">OK</button></form>
        </Dialog>, document.body,
      )}
    </>
  );
}

/**
 * Sets up the background helper, and shows two small bars when needed:
 * "a new version is ready" with a Refresh button, and "you're offline".
 */
export function AppStatus() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [offline, setOffline] = useState(false);
  const refreshing = useRef(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  useEffect(() => {
    // Only on the real site. While building on a laptop it would hold on to old code.
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    const sw = navigator.serviceWorker;
    let reg: ServiceWorkerRegistration | undefined;
    const watch = (w: ServiceWorker) => w.addEventListener('statechange', () => {
      // Installed while an older version runs this page: offer the refresh. (The very first install needs no refresh.)
      if (w.state === 'installed' && sw.controller) setWaiting(w);
    });
    sw.register('/sw.js', { scope: '/' }).then((r) => {
      reg = r;
      if (r.waiting && sw.controller) setWaiting(r.waiting);
      if (r.installing) watch(r.installing);
      r.addEventListener('updatefound', () => { if (r.installing) watch(r.installing); });
    }).catch(() => { /* the app still works without it */ });
    // Look for a new version when someone comes back to the app, and every half hour while it stays open.
    const check = () => { if (document.visibilityState === 'visible') reg?.update().catch(() => {}); };
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 30 * 60 * 1000);
    const reload = () => { if (refreshing.current) window.location.reload(); };
    sw.addEventListener('controllerchange', reload);
    return () => { document.removeEventListener('visibilitychange', check); clearInterval(timer); sw.removeEventListener('controllerchange', reload); };
  }, []);

  if (offline) {
    return <p className="app-bar offline no-print" role="status"><span className="app-bar-dot" aria-hidden="true" />You’re offline. Nothing is lost, and we’ll carry on as soon as you’re back.</p>;
  }
  if (!waiting) return null;
  return (
    <div className="app-bar no-print" role="status">
      <span>A new version of Yardbook is ready.</span>
      <button type="button" onClick={() => { refreshing.current = true; waiting.postMessage('yb-refresh'); }}>Refresh</button>
    </div>
  );
}
