'use client';

import React, { useState, useEffect, useRef } from 'react';
import styles from './tools.module.css';
import { CHROMATIC_FLAT, CHROMATIC_SHARP } from '../library/chord-editor/chord-types';
import { getChordNotes, GuitarDiagramSvg, PianoDiagram } from '../library/chord-editor/chord-symbol';
import { getGuitarVoicings } from '../library/chord-editor/guitar-chords';
import { getSemitoneDistance } from '../library/transpose';
import type { Workspace } from '../shared/types';
import { identifyChord, supportedChordTypes } from './identify-chord';

export type ToolId = 'capo' | 'metronome' | 'tuner' | 'chord-finder' | 'pitch-pipe';

export interface ToolsViewProps {
  activeWorkspace?: Workspace;
  initialToolId?: string | null;
  initialOpId?: string | null;
  onNavigateHome: () => void;
  onSelectTool?: (toolId: string | null, opId?: string | null) => void;
}

interface ToolDefinition {
  id: ToolId;
  title: string;
  category: string;
  icon: string;
  description: string;
  operations: {
    id: string;
    title: string;
    icon: string;
    summary: string;
  }[];
}

const TOOLS_CATALOG: ToolDefinition[] = [
  {
    id: 'capo',
    title: 'Capo Finder',
    category: 'Guitar Transposition',
    icon: '🎸',
    description: 'Calculate guitar capo positions, convert open chord shapes (C, G, D, Em) to concert keys, and reverse-calculate capo pitch.',
    operations: [
      { id: 'target', title: 'Target Key Capo', icon: '🎯', summary: 'Find capo fret for song key & preferred open shapes' },
      { id: 'reverse', title: 'Reverse Capo', icon: '🔄', summary: 'Calculate sounding concert key from capo fret & shapes' },
      { id: 'matrix', title: 'Capo Reference Matrix', icon: '📊', summary: '12-key transposition table across frets 1 to 7' },
    ],
  },
  {
    id: 'metronome',
    title: 'Pro Metronome',
    category: 'Timing & Rhythm',
    icon: '⏱️',
    description: 'High-precision Web Audio click track with visual pendulum, interactive tap tempo detector, and custom time signatures.',
    operations: [
      { id: 'standard', title: 'Precision Click & Tempo', icon: '🔔', summary: 'Audio click track with BPM dial and tempo presets' },
      { id: 'tap', title: 'Tap Tempo Detector', icon: '👆', summary: 'Tap rhythm with mouse or spacebar to detect real-time BPM' },
      { id: 'signatures', title: 'Time Signatures & Accents', icon: '🎼', summary: '4/4, 3/4, 6/8, 2/4 with accented downbeat chimes' },
    ],
  },
  {
    id: 'tuner',
    title: 'Instrument Tuner',
    category: 'Pitch & Tuning',
    icon: '🎛️',
    description: 'Audio string pitch reference tone synthesizer and live chromatic microphone pitch detector for guitar, bass, and ukulele.',
    operations: [
      { id: 'reference', title: 'String Reference Tones', icon: '🔊', summary: 'Click individual guitar strings (E A D G B E) for pitch reference' },
      { id: 'mic', title: 'Live Chromatic Mic Tuner', icon: '🎙️', summary: 'Microphone pitch detector with cents needle & in-tune lock' },
      { id: 'alternate', title: 'Alternate Tunings', icon: '🎸', summary: 'Drop D, DADGAD, Half Step Down (Eb), Open G, Open D' },
    ],
  },
  {
    id: 'chord-finder',
    title: 'Chord Finder & Voicings',
    category: 'Harmony & Chords',
    icon: '🎹',
    description: 'Explore chord formulas, piano keyboard diagrams, guitar fretboard fingerings, and reverse-identify chords from notes.',
    operations: [
      { id: 'search', title: 'Chord Explorer', icon: '🔍', summary: 'Pick root & quality to view notes, piano keys & guitar diagrams' },
      { id: 'reverse', title: 'Reverse Chord Identifier', icon: '🎹', summary: 'Click keys on a piano keyboard to identify matching chords' },
      { id: 'inversions', title: 'Inversions & Slashes', icon: '📐', summary: 'Choose a chord and compare its bass notes and inversions' },
    ],
  },
  {
    id: 'pitch-pipe',
    title: 'Pitch Pipe & Tone Generator',
    category: 'Vocals & Choir',
    icon: '🎵',
    description: 'Traditional 12-tone chromatic pitch pipe for choir directors, worship leaders, and vocalists with concert pitch calibration.',
    operations: [
      { id: 'chromatic', title: '12-Tone Pitch Wheel', icon: '🎡', summary: 'Click any note (C, D, E, F...) to generate a vocal pitch tone' },
      { id: 'concert', title: 'Concert Pitch (A440 / A432)', icon: '📻', summary: 'Standard 440 Hz reference tone with 432 Hz warm tuning' },
      { id: 'drone', title: 'Vocal Warm-Up Drone', icon: '🧘', summary: 'Continuous tonal pedal drone for vocal scales and warmups' },
    ],
  },
];

export function ToolsView({
  activeWorkspace,
  initialToolId,
  initialOpId,
  onNavigateHome,
  onSelectTool,
}: ToolsViewProps) {
  const [selectedToolId, setSelectedToolId] = useState<ToolId | null>(
    (initialToolId as ToolId) || null
  );
  const [selectedOpId, setSelectedOpId] = useState<string | null>(initialOpId || null);

  useEffect(() => {
    if (initialToolId) {
      setSelectedToolId(initialToolId as ToolId);
      if (initialOpId) {
        setSelectedOpId(initialOpId);
      }
    }
  }, [initialToolId, initialOpId]);

  const activeToolDef = selectedToolId
    ? TOOLS_CATALOG.find((t) => t.id === selectedToolId)
    : null;

  const currentOp =
    activeToolDef && selectedOpId
      ? activeToolDef.operations.find((op) => op.id === selectedOpId) || activeToolDef.operations[0]
      : activeToolDef?.operations[0] || null;

  const handleSelectTool = (toolId: ToolId | null, opId?: string | null) => {
    setSelectedToolId(toolId);
    const def = toolId ? TOOLS_CATALOG.find((t) => t.id === toolId) : null;
    const defaultOp = opId || def?.operations[0]?.id || null;
    setSelectedOpId(defaultOp);
    if (onSelectTool) {
      onSelectTool(toolId, defaultOp);
    }
  };

  const handleSelectOp = (opId: string) => {
    setSelectedOpId(opId);
    if (onSelectTool && selectedToolId) {
      onSelectTool(selectedToolId, opId);
    }
  };

  return (
    <div className={styles.toolsContainer}>
      {/* Top Header */}
      <header className={styles.toolsHeader}>
        <div className={styles.headerLeft}>
          <button
            type="button"
            className={styles.backBtn}
            onClick={() => {
              if (selectedToolId) {
                handleSelectTool(null);
              } else {
                onNavigateHome();
              }
            }}
          >
            ← {selectedToolId ? 'All Tools' : 'Studio Home'}
          </button>
          <h2 className={styles.headerTitle}>
            {activeToolDef ? (
              <>
                <span>{activeToolDef.icon}</span>
                <span>{activeToolDef.title}</span>
              </>
            ) : (
              <span>Studio Music Tools</span>
            )}
          </h2>
          {activeToolDef && (
            <span className={styles.headerCategoryBadge}>{activeToolDef.category}</span>
          )}
        </div>
      </header>

      {/* Main View: Hub vs Dedicated Tool Page */}
      {!selectedToolId || !activeToolDef ? (
        <main className={styles.hubMain}>
          <section className={styles.hubHero}>
            <h1 className={styles.hubHeroTitle}>Studio Music Tools</h1>
            <p className={styles.hubHeroSubtitle}>
              Dedicated musical tools, pitch generators, and calculators built for worship leaders, instrumentalists, and vocalists.
            </p>
          </section>

          <div className={styles.toolsGrid}>
            {TOOLS_CATALOG.map((tool) => (
              <div
                key={tool.id}
                className={styles.toolCard}
                onClick={() => handleSelectTool(tool.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectTool(tool.id);
                  }
                }}
              >
                <div>
                  <div className={styles.toolCardHeader}>
                    <div className={styles.toolIconWrapper}>{tool.icon}</div>
                    <span className={styles.headerCategoryBadge}>{tool.category}</span>
                  </div>
                  <h3 className={styles.toolCardTitle}>{tool.title}</h3>
                  <p className={styles.toolCardDesc}>{tool.description}</p>
                  <div className={styles.toolOperationsList}>
                    {tool.operations.map((op) => (
                      <span key={op.id} className={styles.toolOpTag}>
                        {op.icon} {op.title}
                      </span>
                    ))}
                  </div>
                </div>
                <div className={styles.toolCardAction}>
                  <span>Open Tool</span>
                  <span>→</span>
                </div>
              </div>
            ))}
          </div>
        </main>
      ) : (
        /* Dedicated Tool Page */
        <main className={styles.toolPageMain}>
          {/* Banner */}
          <div className={styles.toolPageBanner}>
            <div className={styles.toolPageIcon}>{activeToolDef.icon}</div>
            <div className={styles.toolPageMeta}>
              <h1 className={styles.toolPageTitle}>{activeToolDef.title}</h1>
              <p className={styles.toolPageDesc}>{activeToolDef.description}</p>
            </div>
          </div>

          {/* Operations Section: A Card for each operation */}
          <section className={styles.operationsSection}>
            <div className={styles.operationsSectionLabel}>
              <span>Available Operations ({activeToolDef.operations.length})</span>
              <span>— Press a card to activate</span>
            </div>
            <div className={styles.operationsGrid}>
              {activeToolDef.operations.map((op) => {
                const isActive = currentOp?.id === op.id;
                return (
                  <div
                    key={op.id}
                    className={`${styles.operationCard} ${isActive ? styles.operationCardActive : ''}`}
                    onClick={() => handleSelectOp(op.id)}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isActive}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectOp(op.id);
                      }
                    }}
                  >
                    <div className={styles.opCardHeader}>
                      <span className={styles.opCardIcon}>{op.icon}</span>
                      {isActive && <span className={styles.opActiveBadge}>Active</span>}
                    </div>
                    <h4 className={styles.opCardTitle}>{op.title}</h4>
                    <p className={styles.opCardSummary}>{op.summary}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Active Operation Workspace */}
          {currentOp && (
            <section className={styles.operationWorkspace}>
              <div className={styles.workspaceHeader}>
                <div>
                  <h3 className={styles.workspaceTitle}>
                    <span>{currentOp.icon}</span>
                    <span>{currentOp.title}</span>
                  </h3>
                  <p className={styles.workspaceDesc}>{currentOp.summary}</p>
                </div>
              </div>

              {/* Render Tool-Specific Operation Component */}
              {selectedToolId === 'capo' && (
                <CapoToolOperations opId={currentOp.id} />
              )}
              {selectedToolId === 'metronome' && (
                <MetronomeToolOperations opId={currentOp.id} />
              )}
              {selectedToolId === 'tuner' && (
                <TunerToolOperations opId={currentOp.id} />
              )}
              {selectedToolId === 'chord-finder' && (
                <ChordFinderToolOperations opId={currentOp.id} />
              )}
              {selectedToolId === 'pitch-pipe' && (
                <PitchPipeToolOperations opId={currentOp.id} />
              )}
            </section>
          )}
        </main>
      )}
    </div>
  );
}

/* ==========================================================================
   TOOL 1: CAPO FINDER OPERATIONS
   ========================================================================== */
function CapoToolOperations({ opId }: { opId: string }) {
  const [concertKey, setConcertKey] = useState('Eb');
  const [preferredShape, setPreferredShape] = useState('C');
  const [fretPick, setFretPick] = useState(3);
  const [shapePick, setShapePick] = useState('G');

  const concertNotes = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const shapeNotes = ['C', 'G', 'D', 'A', 'E', 'F', 'Am', 'Em', 'Dm'];

  // Op 1: Target Key
  const targetFret = getSemitoneDistance(preferredShape.replace('m', ''), concertKey.replace('m', ''));

  // Op 2: Reverse Capo
  const chromatic = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const baseIdx = chromatic.indexOf(shapePick.replace('m', ''));
  const reverseSoundingKey = baseIdx !== -1 ? chromatic[(baseIdx + fretPick) % 12] + (shapePick.includes('m') ? 'm' : '') : '—';

  if (opId === 'target') {
    return (
      <div>
        <div className={styles.toolFieldGroup}>
          <div className={styles.toolField}>
            <label>Song Concert Key</label>
            <select
              className={styles.toolSelect}
              value={concertKey}
              onChange={(e) => setConcertKey(e.target.value)}
            >
              <optgroup label="Major Keys">
                {['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'].map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </optgroup>
              <optgroup label="Minor Keys">
                {['Am', 'Bbm', 'Bm', 'Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'Abm'].map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className={styles.toolField}>
            <label>Preferred Open Shapes</label>
            <select
              className={styles.toolSelect}
              value={preferredShape}
              onChange={(e) => setPreferredShape(e.target.value)}
            >
              <option value="C">C shape family (C, F, G, Am)</option>
              <option value="G">G shape family (G, C, D, Em)</option>
              <option value="D">D shape family (D, G, A, Bm)</option>
              <option value="E">E shape family (E, A, B, C#m)</option>
              <option value="A">A shape family (A, D, E, F#m)</option>
            </select>
          </div>
        </div>

        <div className={styles.toolResultBox}>
          <div style={{ color: 'var(--nb-muted)', fontSize: '0.85rem' }}>Calculated Capo Placement:</div>
          <div className={styles.toolResultValue}>
            {targetFret === 0 ? 'No Capo Needed (Open Strings)' : `Capo Fret ${targetFret}`}
          </div>
          <div style={{ color: 'var(--nb-ink)', fontSize: '0.88rem', marginTop: '0.5rem' }}>
            Play in <strong>{preferredShape} shapes</strong> with Capo on <strong>Fret {targetFret}</strong> to sound in concert <strong>{concertKey}</strong>.
          </div>
        </div>
      </div>
    );
  }

  if (opId === 'reverse') {
    return (
      <div>
        <div className={styles.toolFieldGroup}>
          <div className={styles.toolField}>
            <label>Capo Fret Position</label>
            <select
              className={styles.toolSelect}
              value={fretPick}
              onChange={(e) => setFretPick(Number(e.target.value))}
            >
              {Array.from({ length: 11 }, (_, i) => i + 1).map((f) => (
                <option key={f} value={f}>Capo Fret {f}</option>
              ))}
            </select>
          </div>

          <div className={styles.toolField}>
            <label>Guitar Chord Shape Played</label>
            <select
              className={styles.toolSelect}
              value={shapePick}
              onChange={(e) => setShapePick(e.target.value)}
            >
              {shapeNotes.map((s) => (
                <option key={s} value={s}>{s} shape</option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.toolResultBox}>
          <div style={{ color: 'var(--nb-muted)', fontSize: '0.85rem' }}>Actual Sounding Concert Key:</div>
          <div className={styles.toolResultValue}>{reverseSoundingKey}</div>
          <div style={{ color: 'var(--nb-ink)', fontSize: '0.88rem', marginTop: '0.5rem' }}>
            When guitar plays shape <strong>{shapePick}</strong> on <strong>Fret {fretPick}</strong>, piano, bass, and vocals should play in <strong>{reverseSoundingKey}</strong>.
          </div>
        </div>
      </div>
    );
  }

  // Op 3: Matrix
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', textAlign: 'center' }}>
        <thead>
          <tr style={{ background: 'rgba(255,255,255,0.06)', color: 'var(--nb-accent-text)' }}>
            <th style={{ padding: '0.65rem 0.5rem', borderBottom: '1px solid #333' }}>Shape</th>
            {[1, 2, 3, 4, 5, 6, 7].map((f) => (
              <th key={f} style={{ padding: '0.65rem 0.5rem', borderBottom: '1px solid #333' }}>Capo {f}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {['C', 'G', 'D', 'A', 'E'].map((shape) => {
            const b = chromatic.indexOf(shape);
            return (
              <tr key={shape} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                <td style={{ padding: '0.6rem 0.5rem', fontWeight: 750, color: 'var(--nb-ink)' }}>{shape}</td>
                {[1, 2, 3, 4, 5, 6, 7].map((fret) => (
                  <td key={fret} style={{ padding: '0.6rem 0.5rem', color: 'var(--nb-accent-text)' }}>
                    {chromatic[(b + fret) % 12]}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ==========================================================================
   TOOL 2: METRONOME OPERATIONS
   ========================================================================== */
function MetronomeToolOperations({ opId }: { opId: string }) {
  const [bpm, setBpm] = useState(76);
  const [isPlaying, setIsPlaying] = useState(false);
  const [signature, setSignature] = useState<'4/4' | '3/4' | '2/4' | '6/8'>('4/4');
  const [currentBeat, setCurrentBeat] = useState(0);
  const [taps, setTaps] = useState<number[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const beatRef = useRef(0);

  const getClicksPerBar = () => {
    if (signature === '3/4') return 3;
    if (signature === '2/4') return 2;
    if (signature === '6/8') return 6;
    return 4;
  };

  const playClick = (isAccent: boolean) => {
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      osc.frequency.value = isAccent ? 1200 : 750;
      gain.gain.setValueAtTime(isAccent ? 0.45 : 0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch {}
  };

  useEffect(() => {
    if (isPlaying) {
      const clicks = getClicksPerBar();
      const intervalMs = (60_000 / bpm) / (signature === '6/8' ? 2 : 1);
      timerRef.current = window.setInterval(() => {
        const nextBeat = (beatRef.current % clicks) + 1;
        beatRef.current = nextBeat;
        setCurrentBeat(nextBeat);
        playClick(nextBeat === 1);
      }, intervalMs);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
      beatRef.current = 0;
      setCurrentBeat(0);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isPlaying, bpm, signature]);

  const handleTap = () => {
    const now = performance.now();
    const recent = taps.length > 0 && now - taps[taps.length - 1] > 2500 ? [] : taps;
    const updated = [...recent, now].slice(-5);
    setTaps(updated);
    if (updated.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < updated.length; i++) {
        diffs.push(updated[i] - updated[i - 1]);
      }
      const avgMs = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const detectedBpm = Math.min(260, Math.max(30, Math.round(60_000 / avgMs)));
      setBpm(detectedBpm);
    }
  };

  return (
    <div>
      {/* Shared BPM Controller */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '1.5rem', marginBottom: '1.5rem' }}>
        <button
          type="button"
          className={styles.toolActionBtnSecondary}
          onClick={() => setBpm((b) => Math.max(30, b - 5))}
        >
          −5
        </button>
        <button
          type="button"
          className={styles.toolActionBtnSecondary}
          onClick={() => setBpm((b) => Math.max(30, b - 1))}
        >
          −1
        </button>

        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '2.5rem', fontWeight: 850, color: 'var(--nb-accent-text)', lineHeight: 1 }}>{bpm}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--nb-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', marginTop: '0.2rem' }}>
            BPM • {bpm < 60 ? 'Largo' : bpm < 76 ? 'Adagio' : bpm < 108 ? 'Andante' : bpm < 120 ? 'Moderato' : bpm < 168 ? 'Allegro' : 'Presto'}
          </div>
        </div>

        <button
          type="button"
          className={styles.toolActionBtnSecondary}
          onClick={() => setBpm((b) => Math.min(260, b + 1))}
        >
          +1
        </button>
        <button
          type="button"
          className={styles.toolActionBtnSecondary}
          onClick={() => setBpm((b) => Math.min(260, b + 5))}
        >
          +5
        </button>
      </div>

      {/* Slider */}
      <div style={{ marginBottom: '1.5rem', padding: '0 1rem' }}>
        <input
          type="range"
          min={30}
          max={260}
          value={bpm}
          onChange={(e) => setBpm(Number(e.target.value))}
          style={{ width: '100%', accentColor: '#d4af37', cursor: 'pointer' }}
        />
      </div>

      {/* Beat Dots Flasher */}
      <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', marginBottom: '1.75rem' }}>
        {Array.from({ length: getClicksPerBar() }, (_, i) => i + 1).map((beat) => (
          <div
            key={beat}
            style={{
              width: '24px',
              height: '24px',
              borderRadius: '50%',
              background: currentBeat === beat ? (beat === 1 ? '#ef4444' : '#fbbf24') : 'rgba(255,255,255,0.12)',
              boxShadow: currentBeat === beat ? (beat === 1 ? '0 0 14px #ef4444' : '0 0 10px #fbbf24') : 'none',
              transition: 'all 0.08s ease',
            }}
          />
        ))}
      </div>

      {/* Operation-specific view */}
      {opId === 'standard' && (
        <div style={{ textAlign: 'center' }}>
          <button
            type="button"
            className={styles.toolActionBtn}
            onClick={() => setIsPlaying((p) => !p)}
            style={{ minWidth: '160px', fontSize: '1.05rem', padding: '0.85rem 1.8rem' }}
          >
            {isPlaying ? '⏸ Pause Click' : '▶ Start Metronome'}
          </button>
        </div>
      )}

      {opId === 'tap' && (
        <div style={{ textAlign: 'center' }}>
          <button
            type="button"
            onClick={handleTap}
            style={{
              width: '180px',
              height: '180px',
              borderRadius: '50%',
              background: 'radial-gradient(circle, #2d2f44 0%, #1a1b28 100%)',
              border: '3px solid #d4af37',
              color: 'var(--nb-accent-text)',
              fontSize: '1.15rem',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 6px 20px rgba(0,0,0,0.3)',
              margin: '0 auto',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.4rem',
            }}
          >
            <span>TAP TEMPO</span>
            <span style={{ fontSize: '0.75rem', color: 'var(--nb-muted)', fontWeight: 500 }}>
              {taps.length > 0 ? `${taps.length} taps recorded` : 'Click repeatedly'}
            </span>
          </button>
          <div style={{ marginTop: '1.25rem' }}>
            <button
              type="button"
              className={styles.toolActionBtnSecondary}
              onClick={() => setIsPlaying((p) => !p)}
            >
              {isPlaying ? 'Stop' : 'Start with Tapped BPM'}
            </button>
          </div>
        </div>
      )}

      {opId === 'signatures' && (
        <div style={{ textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', marginBottom: '1.5rem' }}>
            {(['4/4', '3/4', '2/4', '6/8'] as const).map((sig) => (
              <button
                key={sig}
                type="button"
                className={signature === sig ? styles.toolActionBtn : styles.toolActionBtnSecondary}
                onClick={() => setSignature(sig)}
                style={{ minWidth: '70px' }}
              >
                {sig}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={styles.toolActionBtn}
            onClick={() => setIsPlaying((p) => !p)}
          >
            {isPlaying ? 'Stop' : `Play in ${signature}`}
          </button>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   TOOL 3: INSTRUMENT TUNER OPERATIONS
   ========================================================================== */
function TunerToolOperations({ opId }: { opId: string }) {
  const [playingString, setPlayingString] = useState<string | null>(null);
  const [micActive, setMicActive] = useState(false);
  const [detectedPitch, setDetectedPitch] = useState<{ note: string; cents: number; hz: number } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micIntervalRef = useRef<number | null>(null);

  const standardStrings = [
    { name: 'E2', hz: 82.41, label: '6th String (Low E)' },
    { name: 'A2', hz: 110.0, label: '5th String (A)' },
    { name: 'D3', hz: 146.83, label: '4th String (D)' },
    { name: 'G3', hz: 196.0, label: '3rd String (G)' },
    { name: 'B3', hz: 246.94, label: '2nd String (B)' },
    { name: 'E4', hz: 329.63, label: '1st String (High E)' },
  ];

  const playTone = (hz: number, name: string) => {
    if (playingString === name) {
      if (oscRef.current) {
        oscRef.current.stop();
        oscRef.current.disconnect();
      }
      setPlayingString(null);
      return;
    }

    if (oscRef.current) {
      oscRef.current.stop();
      oscRef.current.disconnect();
    }

    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') void ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    oscRef.current = osc;
    setPlayingString(name);
  };

  useEffect(() => {
    return () => {
      if (oscRef.current) {
        oscRef.current.stop();
        oscRef.current.disconnect();
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (micIntervalRef.current) {
        clearInterval(micIntervalRef.current);
      }
    };
  }, []);

  const startMicTuner = async () => {
    if (micActive) {
      if (micStreamRef.current) micStreamRef.current.getTracks().forEach((t) => t.stop());
      if (micIntervalRef.current) clearInterval(micIntervalRef.current);
      setMicActive(false);
      setDetectedPitch(null);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      }
      const ctx = audioCtxRef.current;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      const buffer = new Float32Array(analyser.fftSize);
      setMicActive(true);

      micIntervalRef.current = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buffer);
        // Autocorrelation pitch detection
        let sumSq = 0;
        for (let i = 0; i < buffer.length; i++) sumSq += buffer[i] * buffer[i];
        if (sumSq / buffer.length < 0.0001) return;

        let bestR = 0;
        let bestPeriod = 0;
        for (let period = 30; period < 500; period++) {
          let r = 0;
          for (let i = 0; i < buffer.length - period; i++) {
            r += buffer[i] * buffer[i + period];
          }
          if (r > bestR) {
            bestR = r;
            bestPeriod = period;
          }
        }
        if (bestPeriod > 0) {
          const hz = ctx.sampleRate / bestPeriod;
          if (hz >= 60 && hz <= 800) {
            const noteNum = 12 * (Math.log(hz / 440) / Math.log(2)) + 69;
            const nearest = Math.round(noteNum);
            const cents = Math.round((noteNum - nearest) * 100);
            const notes = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
            const noteName = notes[((nearest % 12) + 12) % 12];
            setDetectedPitch({ note: noteName, cents, hz: Math.round(hz * 10) / 10 });
          }
        }
      }, 100);
    } catch {
      alert('Microphone access denied or unavailable.');
    }
  };

  if (opId === 'reference') {
    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.75rem' }}>
          {standardStrings.map((s) => (
            <button
              key={s.name}
              type="button"
              className={playingString === s.name ? styles.toolActionBtn : styles.toolActionBtnSecondary}
              onClick={() => playTone(s.hz, s.name)}
              style={{ padding: '1rem', flexDirection: 'column', gap: '0.25rem' }}
            >
              <span style={{ fontSize: '1.4rem', fontWeight: 800 }}>{s.name}</span>
              <span style={{ fontSize: '0.74rem', opacity: 0.8 }}>{s.hz} Hz</span>
              <span style={{ fontSize: '0.7rem', opacity: 0.65 }}>{playingString === s.name ? 'Playing…' : 'Tap to hear'}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (opId === 'mic') {
    return (
      <div style={{ textAlign: 'center' }}>
        <button
          type="button"
          className={styles.toolActionBtn}
          onClick={startMicTuner}
          style={{ marginBottom: '1.5rem' }}
        >
          {micActive ? '⏹ Stop Microphone Tuner' : '🎙️ Start Microphone Tuner'}
        </button>

        {micActive && (
          <div className={styles.toolResultBox} style={{ maxWidth: '400px', margin: '0 auto' }}>
            <div style={{ fontSize: '3rem', fontWeight: 900, color: detectedPitch && Math.abs(detectedPitch.cents) < 5 ? 'var(--nb-success-text)' : 'var(--nb-accent-text)' }}>
              {detectedPitch ? detectedPitch.note : '—'}
            </div>
            <div style={{ fontSize: '1rem', color: 'var(--nb-ink)' }}>
              {detectedPitch ? `${detectedPitch.hz} Hz` : 'Listening for instrument…'}
            </div>
            {detectedPitch && (
              <div style={{ marginTop: '0.85rem' }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: Math.abs(detectedPitch.cents) < 5 ? '#22c55e' : detectedPitch.cents < 0 ? '#ef4444' : '#3b82f6' }}>
                  {Math.abs(detectedPitch.cents) < 5 ? 'IN TUNE ✓' : detectedPitch.cents < 0 ? `${detectedPitch.cents} cents (Flat)` : `+${detectedPitch.cents} cents (Sharp)`}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Alternate Tunings
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
      {[
        { name: 'Drop D', notes: 'D A D G B E', desc: 'Heavy rock, worship ballads, deep low bass' },
        { name: 'DADGAD', notes: 'D A D G A D', desc: 'Celtic, open folk, ethereal acoustic worship' },
        { name: 'Half-Step Down', notes: 'Eb Ab Db Gb Bb Eb', desc: 'Hendrix, SRV, easier vocal reach' },
        { name: 'Open G', notes: 'D G D G B D', desc: 'Keith Richards, blues slide guitar' },
      ].map((alt) => (
        <div key={alt.name} className={styles.toolResultBox} style={{ margin: 0 }}>
          <h4 style={{ color: 'var(--nb-ink)', margin: '0 0 0.35rem' }}>{alt.name}</h4>
          <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--nb-accent-text)', letterSpacing: '0.1em' }}>
            {alt.notes}
          </div>
          <p style={{ color: 'var(--nb-muted)', fontSize: '0.78rem', margin: '0.4rem 0 0' }}>{alt.desc}</p>
        </div>
      ))}
    </div>
  );
}

/* ==========================================================================
   TOOL 4: CHORD FINDER OPERATIONS
   ========================================================================== */
function ChordFinderToolOperations({ opId }: { opId: string }) {
  const [root, setRoot] = useState('G');
  const [quality, setQuality] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<number[]>([7, 11, 2]); // G B D
  const chordName = root + quality;
  const { noteNames, pianoIndices } = getChordNotes(chordName || 'C');
  const voicings = getGuitarVoicings(chordName || 'C');

  const roots = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const qualities = [
    { code: '', label: 'Major' },
    { code: 'm', label: 'Minor' },
    { code: '7', label: 'Dominant 7th' },
    { code: 'maj7', label: 'Major 7th (Δ7)' },
    { code: 'm7', label: 'Minor 7th' },
    { code: 'sus4', label: 'Suspended 4th' },
    { code: 'sus2', label: 'Suspended 2nd' },
    { code: 'dim', label: 'Diminished (°)' },
    { code: 'aug', label: 'Augmented (+)' },
    { code: 'add9', label: 'Add 9' },
  ];
  const chordSelectors = (
    <div className={styles.toolFieldGroup}>
      <div className={styles.toolField}>
        <label htmlFor="chord-finder-root">Root Note</label>
        <select id="chord-finder-root" className={styles.toolSelect} value={root} onChange={(e) => setRoot(e.target.value)}>
          {roots.map((note) => <option key={note} value={note}>{note}</option>)}
        </select>
      </div>
      <div className={styles.toolField}>
        <label htmlFor="chord-finder-quality">Chord Quality</label>
        <select id="chord-finder-quality" className={styles.toolSelect} value={quality} onChange={(e) => setQuality(e.target.value)}>
          {qualities.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
        </select>
      </div>
    </div>
  );

  if (opId === 'search') {
    return (
      <div>
        {chordSelectors}

        <div className={styles.toolResultBox}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ color: 'var(--nb-muted)', fontSize: '0.82rem' }}>Chord Formula & Notes:</div>
              <div className={styles.toolResultValue}>{chordName}</div>
              <div style={{ color: 'var(--nb-ink)', fontSize: '0.92rem' }}>
                Tones: <strong>{noteNames.join(' – ')}</strong>
              </div>
            </div>
            {voicings[0] && (
              <div style={{ background: 'var(--nb-soft)', padding: '0.5rem', borderRadius: '8px' }}>
                <GuitarDiagramSvg voicing={voicings[0]} />
              </div>
            )}
          </div>
          <div style={{ marginTop: '1rem', background: 'var(--nb-soft)', padding: '0.75rem', borderRadius: '10px' }}>
            <PianoDiagram pianoIndices={pianoIndices} />
          </div>
        </div>
      </div>
    );
  }

  if (opId === 'reverse') {
    const notesAll = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    const blackKeyBoundaries: Partial<Record<number, number>> = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
    const toggleKey = (idx: number) => {
      setSelectedKeys((prev) =>
        prev.includes(idx) ? prev.filter((k) => k !== idx) : [...prev, idx]
      );
    };

    const chosenNotes = selectedKeys.map((k) => notesAll[k]);
    const matches = identifyChord(selectedKeys);
    const seventhWithoutThird = matches.find(({ suffix }) => suffix === '7(no3)');
    const result = chosenNotes.length < 3
      ? 'Select at least three notes.'
      : matches.length === 0
        ? 'No exact match'
        : matches.map(({ root, suffix }) => notesAll[root] + suffix).join(' · ');

    return (
      <div>
        <p style={{ color: 'var(--nb-muted)', fontSize: '0.85rem', margin: '0 0 1rem' }}>
          Click keys on the piano to identify the chord:
        </p>
        <div className={styles.pianoKeyboard} role="group" aria-label="Piano keyboard">
          {notesAll.map((note, idx) => {
            const boundary = blackKeyBoundaries[idx];
            const isSelected = selectedKeys.includes(idx);
            return (
              <button
                key={note}
                type="button"
                aria-pressed={isSelected}
                onClick={() => toggleKey(idx)}
                className={`${styles.pianoKey} ${boundary === undefined ? styles.pianoWhiteKey : styles.pianoBlackKey}`}
                style={boundary === undefined ? undefined : { left: `${boundary / 7 * 100}%` }}
              >
                {note}
              </button>
            );
          })}
        </div>

        <div className={styles.toolResultBox} style={{ marginTop: '1.25rem', textAlign: 'center' }}>
          <div style={{ color: 'var(--nb-muted)', fontSize: '0.82rem' }}>Selected Notes:</div>
          <div style={{ color: 'var(--nb-accent-text)', fontSize: '1.2rem', fontWeight: 800 }}>
            {chosenNotes.length > 0 ? chosenNotes.join(' • ') : 'None selected'}
          </div>
          <div role="status" style={{ marginTop: '0.75rem' }}>
            <div style={{ color: 'var(--nb-muted)', fontSize: '0.82rem' }}>
              {matches.length > 1 ? 'Matching chords' : 'Chord match'}
            </div>
            <strong>{result}</strong>
            {seventhWithoutThird && (
              <p style={{ margin: '0.4rem 0 0', fontSize: '0.85rem' }}>
                Add {notesAll[(seventhWithoutThird.root + 4) % 12]} for {notesAll[seventhWithoutThird.root]}7.
              </p>
            )}
          </div>
          <button
            type="button"
            className={styles.toolActionBtnSecondary}
            style={{ marginTop: '0.75rem' }}
            onClick={() => setSelectedKeys([])}
          >
            Reset
          </button>
        </div>
        <details style={{ marginTop: '1rem', color: 'var(--nb-muted)', fontSize: '0.85rem' }}>
          <summary>Supported chord types</summary>
          <p>{supportedChordTypes.join(' · ')}</p>
          <p>Every type is checked from each selected note as a possible root. Include the root and all notes in the formula to get an exact match.</p>
        </details>
      </div>
    );
  }

  const letters = 'CDEFGAB';
  const rootLetter = letters.indexOf(root[0]);
  const degrees = [0, quality === 'sus2' ? 1 : quality === 'sus4' ? 3 : 2, 4, quality === 'add9' ? 1 : 6];
  const tones = pianoIndices.map((pitch, index) => {
    const letter = letters[(rootLetter + degrees[index]) % letters.length];
    const shift = (pitch - CHROMATIC_SHARP.indexOf(letter) + 18) % 12 - 6;
    return letter + (shift < 0 ? 'b'.repeat(-shift) : '#'.repeat(shift));
  });
  const positions = ['Root Position', '1st Inversion', '2nd Inversion', quality === 'add9' ? 'Added Ninth in the Bass' : '3rd Inversion'];

  return (
    <div>
      {chordSelectors}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '1rem' }}>
        {tones.map((bass, index) => {
          const voicing = [...tones.slice(index), ...tones.slice(0, index)];
          return (
            <div key={index} className={styles.toolResultBox} style={{ margin: 0 }}>
              <h4 style={{ color: 'var(--nb-ink)', margin: '0 0 0.35rem' }}>{positions[index]}</h4>
              <div className={styles.toolResultValue}>
                {index === 0 ? chordName : `${chordName}/${bass}`}
              </div>
              <p style={{ margin: '0.35rem 0 0' }}>{voicing.join(' – ')}</p>
              <p style={{ color: 'var(--nb-muted)', fontSize: '0.8rem', margin: '0.35rem 0 0' }}>Lowest note: {bass}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ==========================================================================
   TOOL 5: PITCH PIPE OPERATIONS
   ========================================================================== */
function PitchPipeToolOperations({ opId }: { opId: string }) {
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);

  const notes = [
    { name: 'C', hz: 261.63 },
    { name: 'C#', hz: 277.18 },
    { name: 'D', hz: 293.66 },
    { name: 'Eb', hz: 311.13 },
    { name: 'E', hz: 329.63 },
    { name: 'F', hz: 349.23 },
    { name: 'F#', hz: 369.99 },
    { name: 'G', hz: 392.0 },
    { name: 'Ab', hz: 415.3 },
    { name: 'A', hz: 440.0 },
    { name: 'Bb', hz: 466.16 },
    { name: 'B', hz: 493.88 },
  ];

  const playPitch = (hz: number, name: string) => {
    if (activeNote === name) {
      if (oscRef.current) {
        oscRef.current.stop();
        oscRef.current.disconnect();
      }
      setActiveNote(null);
      return;
    }

    if (oscRef.current) {
      oscRef.current.stop();
      oscRef.current.disconnect();
    }

    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') void ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.35, ctx.currentTime);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    oscRef.current = osc;
    setActiveNote(name);
  };

  useEffect(() => {
    return () => {
      if (oscRef.current) {
        oscRef.current.stop();
        oscRef.current.disconnect();
      }
    };
  }, []);

  if (opId === 'chromatic') {
    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))', gap: '0.65rem' }}>
          {notes.map((n) => (
            <button
              key={n.name}
              type="button"
              className={activeNote === n.name ? styles.toolActionBtn : styles.toolActionBtnSecondary}
              onClick={() => playPitch(n.hz, n.name)}
              style={{ padding: '1rem 0.5rem', textAlign: 'center' }}
            >
              <div style={{ fontSize: '1.3rem', fontWeight: 800 }}>{n.name}</div>
              <div style={{ fontSize: '0.68rem', opacity: 0.7, marginTop: '0.2rem' }}>{Math.round(n.hz)} Hz</div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (opId === 'concert') {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', gap: '1.25rem' }}>
        <button
          type="button"
          className={activeNote === 'A440' ? styles.toolActionBtn : styles.toolActionBtnSecondary}
          onClick={() => playPitch(440, 'A440')}
          style={{ padding: '1.5rem', minWidth: '160px', flexDirection: 'column' }}
        >
          <span style={{ fontSize: '1.8rem', fontWeight: 850 }}>A = 440 Hz</span>
          <span style={{ fontSize: '0.78rem', opacity: 0.8 }}>Standard Concert Pitch</span>
        </button>

        <button
          type="button"
          className={activeNote === 'A432' ? styles.toolActionBtn : styles.toolActionBtnSecondary}
          onClick={() => playPitch(432, 'A432')}
          style={{ padding: '1.5rem', minWidth: '160px', flexDirection: 'column' }}
        >
          <span style={{ fontSize: '1.8rem', fontWeight: 850 }}>A = 432 Hz</span>
          <span style={{ fontSize: '0.78rem', opacity: 0.8 }}>Verdi / Natural Tuning</span>
        </button>
      </div>
    );
  }

  // Vocal Drone
  return (
    <div style={{ textAlign: 'center' }}>
      <p style={{ color: 'var(--nb-muted)', fontSize: '0.86rem', margin: '0 0 1rem' }}>
        Generate continuous key drone for choir warmups and scale intonation:
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.5rem' }}>
        {notes.map((n) => (
          <button
            key={n.name}
            type="button"
            className={activeNote === `drone-${n.name}` ? styles.toolActionBtn : styles.toolActionBtnSecondary}
            onClick={() => playPitch(n.hz / 2, `drone-${n.name}`)}
          >
            Drone in {n.name}
          </button>
        ))}
      </div>
    </div>
  );
}
