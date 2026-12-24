/**
 * api.js
 * Dev:  proxied via Vite → localhost:8080 (FastAPI)
 * Prod: static JSON files bundled in Vercel at /data/football/
 */

const isDev = import.meta.env.DEV
const API   = '/api'
const DATA  = '/data'

export async function fetchDates(sport = 'football') {
  if (isDev) {
    const r = await fetch(`${API}/dates?sport=${sport}`)
    if (!r.ok) throw new Error(`Failed to fetch ${sport} dates`)
    const d = await r.json()
    return d.dates
  }
  const r = await fetch(`${DATA}/${sport}/dates_index.json?t=${Date.now()}`)
  if (!r.ok) throw new Error(`Failed to fetch ${sport} dates index`)
  const d = await r.json()
  return d.dates
}

export async function fetchPredictions(date, sport = 'football') {
  if (isDev) {
    const r = await fetch(`${API}/${sport}?date=${date}`)
    if (!r.ok) throw new Error(`No ${sport} predictions for ${date}`)
    return r.json()
  }
  const r = await fetch(`${DATA}/${sport}/universal_predictions_${date}.json?t=${Date.now()}`)
  if (!r.ok) throw new Error(`No ${sport} predictions for ${date}`)
  return r.json()
}

export async function fetchLeaderboard(sport = 'football') {
  if (isDev) {
    const r = await fetch(`${API}/leaderboard?sport=${sport}`)
    if (!r.ok) return []
    const d = await r.json()
    return d.leaderboard || []
  }
  const r = await fetch(`${DATA}/${sport}/league_leaderboard.json?t=${Date.now()}`)
  if (!r.ok) return []
  const d = await r.json()
  return d.leaderboard || []
}

export async function fetchTeamLeaderboard(sport = 'football') {
  if (isDev) {
    // Falls back to static fetch if dev API isn't built out for teams yet
    try {
      const r = await fetch(`${API}/team_leaderboard?sport=${sport}`)
      if (r.ok) {
        const d = await r.json()
        return d.leaderboard || []
      }
    } catch (e) {}
  }
  
  const lbFile = sport === 'football' ? 'football_leaderboard.json' : 'basketball_leaderboard.json'
  const r = await fetch(`${DATA}/${sport}/${lbFile}?t=${Date.now()}`)
  if (!r.ok) return []
  const d = await r.json()
  return d.leaderboard || []
}

export async function fetchBasketballSignalStats() {
  try {
    const r = await fetch(`${DATA}/basketball/basketball_signal_stats.json?t=${Date.now()}`)
    if (r.ok) return r.json()
  } catch (e) {}
  return null
}

export async function fetchFibaTrankRatings() {
  try {
    const r = await fetch(`${DATA}/basketball/fiba_trank_ratings.json?t=${Date.now()}`)
    if (r.ok) return r.json()
  } catch (e) {}
  return null
}

export async function fetchPlayerProps(date = 'latest') {
  try {
    // Strip _v2 or v2_ suffix from date (e.g. '2026-11-26_v2' -> '2026-11-26')
    const cleanDate = date ? String(date).replace(/_?v2_?/gi, '').trim() : ''
    const targetFile = (cleanDate && cleanDate !== 'latest')
      ? `nba_player_props_${cleanDate}.json`
      : 'nba_player_props_latest.json'

    const r = await fetch(`${DATA}/basketball/${targetFile}?t=${Date.now()}`)
    if (r.ok) {
      const contentType = r.headers.get('content-type') || ''
      // If Vercel rewrote missing file to index.html, skip it
      if (!contentType.includes('text/html')) {
        const data = await r.json()
        if (data && (data.standard_value_plays || data.value_plays || data.all_props || data.total_evaluated)) {
          return data
        }
      }
    }
    return null
  } catch (e) {
    console.error('Error fetching player props:', e)
    return null
  }
}

export async function fetchDartsRankings() {
  try {
    const r = await fetch(`${DATA}/darts/darts_power_rankings.json?t=${Date.now()}`)
    if (r.ok) return r.json()
  } catch (e) {}
  return null
}

export async function fetchDartsDaily() {
  try {
    const r = await fetch(`${DATA}/darts/darts_daily_predictions.json?t=${Date.now()}`)
    if (r.ok) return r.json()
  } catch (e) {}
  return null
}
