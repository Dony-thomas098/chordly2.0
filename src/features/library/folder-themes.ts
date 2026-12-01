export interface FolderTheme {
  id: string;
  label: string;
  gradient: string;
  accentColor: string;
  badgeText: string;
  iconType: 'worship' | 'malayalam' | 'practice' | 'band' | 'personal' | 'special';
}

export const FOLDER_THEMES: Record<string, FolderTheme> = {
  worship: {
    id: 'worship',
    label: 'Celestial Gold',
    badgeText: 'WORSHIP',
    accentColor: '#f59e0b',
    gradient: 'linear-gradient(135deg, #2b1402 0%, #582a06 40%, #a16207 80%, #d97706 100%)',
    iconType: 'worship',
  },
  malayalam: {
    id: 'malayalam',
    label: 'Mystic Indigo',
    badgeText: 'MALAYALAM',
    accentColor: '#38bdf8',
    gradient: 'linear-gradient(135deg, #091e3a 0%, #172554 45%, #0e7490 85%, #06b6d4 100%)',
    iconType: 'malayalam',
  },
  practice: {
    id: 'practice',
    label: 'Cyber Synth',
    badgeText: 'PRACTICE',
    accentColor: '#d946ef',
    gradient: 'linear-gradient(135deg, #280a42 0%, #4a044e 45%, #86198f 80%, #c026d3 100%)',
    iconType: 'practice',
  },
  band: {
    id: 'band',
    label: 'Stage Emerald',
    badgeText: 'BAND',
    accentColor: '#10b981',
    gradient: 'linear-gradient(135deg, #022319 0%, #064e3b 45%, #047857 80%, #10b981 100%)',
    iconType: 'band',
  },
  personal: {
    id: 'personal',
    label: 'Velvet Obsidian',
    badgeText: 'PERSONAL',
    accentColor: '#fb7185',
    gradient: 'linear-gradient(135deg, #18181b 0%, #27272a 40%, #4c0519 80%, #9f1239 100%)',
    iconType: 'personal',
  },
  special: {
    id: 'special',
    label: 'Sunset Amber',
    badgeText: 'SPECIAL',
    accentColor: '#f97316',
    gradient: 'linear-gradient(135deg, #2c0b0e 0%, #431407 45%, #9a3412 80%, #ea580c 100%)',
    iconType: 'special',
  },
};
