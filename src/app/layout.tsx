import './globals.css';
import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { ClientErrorReporter } from '../components/client-error-reporter';

export const metadata: Metadata = {
  title: 'Chordly Studio',
  description: 'Music studio chords and lyrics collaboration',
  icons: {
    icon: '/assets/chordly_symbol.png',
    shortcut: '/assets/chordly_symbol.png',
    apple: '/assets/chordly_symbol.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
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
        {children}
      </body>
    </html>
  );
}
