'use client';

import styles from './neo-brutalist-splash.module.css';

export function NeoBrutalistSplash() {
  return (
    <div className={styles.backdrop}>
      <div className={styles.paperGrain} aria-hidden="true" />

      <div className={styles.cardFrame}>
        <div className={styles.card}>
          <div className={styles.cardGrain} aria-hidden="true" />

          {/* Top-left lime geometric stripes */}
          <svg
            className={styles.cornerStripesTopLeft}
            viewBox="0 0 96 96"
            fill="none"
            aria-hidden="true"
          >
            <polygon points="0,34 34,0 52,0 0,52" fill="#B7EF16" />
            <polygon points="0,60 60,0 72,0 0,72" fill="#B7EF16" />
          </svg>

          {/* Bottom-right lime geometric stripes */}
          <svg
            className={styles.cornerStripesBottomRight}
            viewBox="0 0 96 96"
            fill="none"
            aria-hidden="true"
          >
            <polygon points="44,96 96,44 96,62 62,96" fill="#B7EF16" />
            <polygon points="24,96 96,24 96,36 36,96" fill="#B7EF16" />
          </svg>

          {/* Thin lime accent lines */}
          <div className={styles.bottomLimeAccent} aria-hidden="true" />
          <div className={styles.rightLimeAccent} aria-hidden="true" />

          {/* Centered branding row: original waveform | vertical divider | original Chordly + STUDIO */}
          <div className={styles.brandRow}>
            <div className={styles.waveformWrap}>
              <img
                src="/assets/chordly_symbol.png"
                alt="Chordly waveform"
                className={styles.waveformImg}
                width={249}
                height={274}
              />
            </div>

            <div className={styles.verticalDivider} aria-hidden="true" />

            <div className={styles.wordmarkCrop} aria-label="Chordly Studio">
              <img
                src="/assets/chordly_logo_dark_text.png"
                alt="Chordly Studio"
                className={styles.wordmarkImg}
                width={782}
                height={237}
              />
            </div>
          </div>

          <div className={styles.horizontalDivider} aria-hidden="true" />

          <div className={styles.statusRow}>
            <span className={styles.limeSquare} aria-hidden="true" />
            <p role="status" className={styles.statusText}>
              Opening Chordly Studio...
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
