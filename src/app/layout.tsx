import './globals.css';
import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { ClientErrorReporter } from '../components/client-error-reporter';
import { NetworkStatusBanner } from '../components/network-status-banner';
import { PwaRegister } from '../components/pwa-register';

export const metadata: Metadata = {
  title: 'Chordly Studio',
  description: 'Music studio chords and lyrics collaboration',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Chordly Studio',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/pwa-icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/pwa-icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/pwa-icon-192.png',
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#17120e',
};

export default function Layout({ children }: { children: ReactNode }) {
  // Browser extensions can add attributes to the root element before hydration.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "try { if (localStorage.getItem('chordly-studio-theme') === 'dark') document.documentElement.dataset.studioTheme = 'dark'; } catch {}" }} />
      </head>
      <body>
        <ClientErrorReporter />
        <NetworkStatusBanner />
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
