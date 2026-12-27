// Small helpers for Yardbook as an installed app on a phone or laptop.

const LAST = 'yb-last-company';

/** Remember the company someone is working in, so the app icon and its shortcuts open it next time. */
export function rememberCompany(id: string) {
  try { localStorage.setItem(LAST, id); } catch { /* private mode: shortcuts fall back to the company list */ }
}
export function forgetCompany(id: string) {
  try { if (localStorage.getItem(LAST) === id) localStorage.removeItem(LAST); } catch { /* nothing to forget */ }
}
export function lastCompany(): string | null {
  try { return localStorage.getItem(LAST); } catch { return null; }
}

/** True when Yardbook is open as an installed app, not in a browser tab. */
export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone and iPad have no install button: people add the app from Safari's Share menu. */
export function isApple(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function isPhoneSize(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 899px)').matches;
}

/** The browser's own install offer, caught early by INSTALL_SCRIPT so it isn't missed while the page loads. */
interface InstallOffer extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
type WithOffer = Window & { __ybOffer?: InstallOffer | null };

export function installOffer(): InstallOffer | null {
  return typeof window === 'undefined' ? null : (window as WithOffer).__ybOffer ?? null;
}

/** Shows the browser's install window. Resolves true if the person said yes. */
export async function askToInstall(): Promise<boolean> {
  const offer = installOffer();
  if (!offer) return false;
  await offer.prompt();
  const { outcome } = await offer.userChoice;
  (window as WithOffer).__ybOffer = null; // each offer can only be used once
  window.dispatchEvent(new Event('yb-install-change'));
  return outcome === 'accepted';
}

/** Runs in the page head, before anything else, to catch the browser's install offer and the moment it is installed. */
export const INSTALL_SCRIPT = `(function(){window.__ybOffer=null;`
  + `addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__ybOffer=e;dispatchEvent(new Event('yb-install-change'));});`
  + `addEventListener('appinstalled',function(){window.__ybOffer=null;try{localStorage.setItem('yb-installed','1')}catch(e){}dispatchEvent(new Event('yb-install-change'));});})();`;
