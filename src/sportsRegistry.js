/**
 * sportsRegistry.js
 * =================
 * Declarative registry for active and planned Multi-Sport Expansion tabs.
 *
 * Active tabs (`enabled: true`) render in Header.jsx and route cleanly in App.jsx.
 * Scaffolded future waves (`enabled: false`) remain hidden until promoted past
 * all 7 Walk-Forward Validation Gates (G1-G7).
 */

export const SPORT_REGISTRY = [
  {
    id: 'basketball',
    label: 'Basketball',
    icon: '\uD83C\uDFC0',
    mode: 'dated_predictions',
    enabled: true,
    wave: 'CORE',
  },
  {
    id: 'football',
    label: 'Football',
    icon: '\u26BD',
    mode: 'dated_predictions',
    enabled: true,
    wave: 'CORE',
  },
  {
    id: 'darts',
    label: 'Darts',
    icon: '\uD83C\uDFAF',
    mode: 'dashboard',
    enabled: true,
    wave: 'CORE',
    rankingsFile: 'darts/darts_power_rankings.json',
    dailyFile: 'darts/darts_daily_predictions.json',
  },
  {
    id: 'hockey',
    label: 'Hockey',
    icon: '\uD83C\uDFD2',
    mode: 'dashboard',
    enabled: true,
    wave: 'CORE',
    rankingsFile: 'hockey/hockey_power_rankings.json',
    dailyFile: 'hockey/hockey_daily_predictions.json',
  },
  // ── Planned Expansion Waves (flip `enabled: true` when promoted at Gate G7) ──
  {
    id: 'handball',
    label: 'Handball',
    icon: '\uD83E\uDD3E',
    mode: 'dashboard',
    enabled: true,
    wave: '1A',
    rankingsFile: 'handball/handball_power_rankings.json',
    dailyFile: 'handball/handball_daily_predictions.json',
  },
  {
    id: 'volleyball',
    label: 'Volleyball',
    icon: '\uD83C\uDFD0',
    mode: 'dashboard',
    enabled: false,
    wave: '1B',
    rankingsFile: 'volleyball/volleyball_power_rankings.json',
    dailyFile: 'volleyball/volleyball_daily_predictions.json',
  },
  {
    id: 'tennis',
    label: 'Tennis',
    icon: '\uD83C\uDFBE',
    mode: 'dashboard',
    enabled: false,
    wave: '1C',
    rankingsFile: 'tennis/tennis_power_rankings.json',
    dailyFile: 'tennis/tennis_daily_predictions.json',
  },
  {
    id: 'rugby',
    label: 'Rugby',
    icon: '\uD83C\uDFC9',
    mode: 'dashboard',
    enabled: false,
    wave: '2B',
    rankingsFile: 'rugby/rugby_power_rankings.json',
    dailyFile: 'rugby/rugby_daily_predictions.json',
  },
  {
    id: 'gridiron',
    label: 'NCAAF/NFL',
    icon: '\uD83C\uDFC8',
    mode: 'dashboard',
    enabled: false,
    wave: '2A',
    rankingsFile: 'gridiron/gridiron_power_rankings.json',
    dailyFile: 'gridiron/gridiron_daily_predictions.json',
  },
]

export const ACTIVE_SPORTS = SPORT_REGISTRY.filter(s => s.enabled)

const SPORT_MAP = new Map(SPORT_REGISTRY.map(s => [s.id, s]))

export function getSportConfig(sportId) {
  return SPORT_MAP.get(sportId) || null
}

export function isDashboardSport(sportId) {
  return getSportConfig(sportId)?.mode === 'dashboard'
}
