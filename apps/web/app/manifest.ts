import type { MetadataRoute } from 'next';

/** What a phone needs to install Yardbook as an app: its name, icon, colours and the shortcuts on a long press. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Yardbook',
    short_name: 'Yardbook',
    description: 'Orders, payments, stock and who owes you, for building-materials sellers.',
    // Opens the company used last (see app/go).
    start_url: '/go/home',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0E1A4D',
    theme_color: '#0E1A4D',
    lang: 'en-NG',
    categories: ['business', 'finance', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'New order', url: '/go/new-order', icons: [{ src: '/icons/new-order.png', sizes: '96x96', type: 'image/png' }] },
      { name: 'Record payment', url: '/go/payment', icons: [{ src: '/icons/payment.png', sizes: '96x96', type: 'image/png' }] },
      { name: 'Who owes you', url: '/go/owing', icons: [{ src: '/icons/owing.png', sizes: '96x96', type: 'image/png' }] },
    ],
  };
}
