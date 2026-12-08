import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy — Chordly Studio',
  description: 'How Chordly Studio collects, stores, exports, and deletes your data.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className="studio-legal">
      <div style={{ maxWidth: 760, margin: '0 auto', lineHeight: 1.7 }}>
        <div style={{ marginBottom: '2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Link href="/" style={{ color: 'var(--nb-accent-text)', textDecoration: 'none', fontWeight: 600 }}>
            ← Back to Chordly Studio
          </Link>
          <Link href="/terms" style={{ color: 'var(--nb-muted)', textDecoration: 'none', fontSize: '0.9rem' }}>
            Terms of Service
          </Link>
        </div>

        <h1 style={{ fontSize: '2rem', fontWeight: 750, color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>
          Privacy Policy
        </h1>
        <p style={{ color: 'var(--nb-muted)', marginBottom: '2rem' }}>
          Last updated: November 26, 2026
        </p>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>1. Data We Collect</h2>
          <p>
            Chordly Studio stores only the information required to operate your account and rehearsal workspaces:
            your email address, display name, band memberships and musical roles, and the folders, chord charts,
            lyrics, setlists, and live session state you create.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>2. Local Cache & Offline Storage</h2>
          <p>
            To support offline rehearsal and instant page switching, Chordly Studio caches your active workspace
            charts and user preferences in your browser&apos;s IndexedDB and localStorage scoped to your user account.
            Signing out clears your cached workspace data from the browser.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>3. Error Telemetry & Security Logs</h2>
          <p>
            When error monitoring is enabled, unhandled client and server exceptions are logged without passwords,
            session tokens, or invitation secrets so we can diagnose reliability issues.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>4. Photo-to-JSON Transcription</h2>
          <p>
            By default, Photo-to-JSON runs optical character recognition (OCR) locally inside your browser and sends
            zero image bytes over the network. If you explicitly opt in to Cloud AI Transcription, your browser strips
            EXIF and file metadata before uploading the prepared image to our server, which forwards it to OpenAI&apos;s
            Responses API with <code>store: false</code> solely to transcribe chords. Chordly Studio does not retain
            uploaded photos after the request completes.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>5. Data Export & Account Deletion</h2>
          <p>
            You can export a JSON copy of your personal workspace data or permanently delete your account at any time
            from <strong>Profile Settings</strong> inside Chordly Studio. Deleting your account removes your personal
            workspace, owned band workspaces (cascading folders, charts, invitations, and live sessions), and
            active memberships.
          </p>
        </section>
      </div>
    </main>
  );
}
