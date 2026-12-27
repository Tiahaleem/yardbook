// Kept outside the 'use client' theme switch so the page head gets the real script text.
export const THEME_KEY = 'yardbook-theme';

/**
 * Runs before the page draws, so dark mode never flashes white first.
 * The page a customer opens from WhatsApp is the seller's document, so it always stays light.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');if(location.pathname.indexOf('/doc')===0)t='light';`
  + `if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t);}catch(e){}})();`;
