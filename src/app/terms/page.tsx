import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service — Chordly Studio',
  description: 'Terms and conditions for using Chordly Studio.',
};

export default function TermsPage() {
  return (
    <main className="studio-legal">
      <div style={{ maxWidth: 760, margin: '0 auto', lineHeight: 1.7 }}>
        <div style={{ marginBottom: '2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Link href="/" style={{ color: 'var(--nb-accent-text)', textDecoration: 'none', fontWeight: 600 }}>
            ← Back to Chordly Studio
          </Link>
          <Link href="/privacy" style={{ color: 'var(--nb-muted)', textDecoration: 'none', fontSize: '0.9rem' }}>
            Privacy Policy
          </Link>
        </div>

        <h1 style={{ fontSize: '2rem', fontWeight: 750, color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>
          Terms of Service
        </h1>
        <p style={{ color: 'var(--nb-muted)', marginBottom: '2rem' }}>
          Last updated: November 26, 2026
        </p>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>1. Acceptable Use</h2>
          <p>
            Chordly Studio is provided for organizing chord charts, vocal lead sheets, setlists, and live rehearsal
            sessions. You are responsible for ensuring you have the right to store and share any charts or lyrics
            uploaded to your personal or band workspaces.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>2. Band Workspaces & Access Control</h2>
          <p>
            Band owners and administrators control invitations, membership approvals, and area permissions (Chords
            and Lyrics). You agree not to attempt unauthorized access to workspaces or areas you have not been
            granted permission to view or edit.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>3. Availability & Backups</h2>
          <p>
            We maintain automated database backups and offline browser caching for resilience during live performances,
            but you may also export your personal workspace data at any time from Profile Settings.
          </p>
        </section>

        <section style={{ marginBottom: '1.75rem' }}>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--nb-ink)', marginBottom: '0.5rem' }}>4. Account Termination</h2>
          <p>
            You may delete your account at any time from Profile Settings, which permanently removes your personal
            workspace and owned bands.
          </p>
        </section>
      </div>
    </main>
  );
}
