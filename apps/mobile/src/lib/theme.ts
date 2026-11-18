/**
 * Tokens copied from apps/web/src/styles.css (:root) so the app and the
 * website read as one product. Change them there first, then here.
 */
export const colors = {
  page: '#f7f5f8',
  panel: '#ffffff',
  hair: '#ece6ef',
  rule: '#f1edf3',
  soft: '#f5f2f7',
  softer: '#faf8fb',

  ink: '#221c26',
  ink2: '#6b6272',
  ink3: '#756d7e',
  ink4: '#c3b8c8',

  pink: '#ef6ea3',
  pinkInk: '#b8336e',
  pinkStrong: '#a8306a',
  pinkDeep: '#7c2148',
  pinkTint: '#fcebf2',

  accent: '#c13b74',
  accentHover: '#a82f63',

  gold: '#c9a24b',
  goldDeep: '#8a6a1f',
  goldTint: '#faf3df',

  yellowInk: '#a97b00',
  yellowTint: '#fef3c7',

  blue: '#dce8fa',
  blueInk: '#4a7fcb',
  blueStrong: '#3f6fb8',
  blueTint: '#eaf1fc',

  green: '#4faf83',
  greenInk: '#2e7d4f',
  greenTint: '#e6f6ec',
  red: '#f04438',

  s1: '#e4699b',
  s2: '#d99a16',
  s3: '#5e92d8',
  track: '#f1f1f5',
  inkPanel: '#2a2230',
} as const;

export const radius = { panel: 20, card: 14, ctl: 10, pill: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Font family names registered in the root layout with useFonts. */
export const fonts = {
  ui: 'PlusJakartaSans_400Regular',
  uiMedium: 'PlusJakartaSans_500Medium',
  uiSemi: 'PlusJakartaSans_600SemiBold',
  uiBold: 'PlusJakartaSans_700Bold',
  display: 'Fraunces_500Medium',
  displaySemi: 'Fraunces_600SemiBold',
} as const;

export const shadow = {
  md: {
    shadowColor: '#221c26',
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
} as const;
