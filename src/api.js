/**
 * api.js
 * Dev:  proxied via Vite → localhost:8080 (FastAPI)
 * Prod: static JSON files bundled in Vercel at /data/football/
 */

import { getSportConfig } from './sportsRegistry'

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

export async function fetchSportRankings(sport) {
  const cfg = getSportConfig(sport)
  if (!cfg?.rankingsFile) return null
  try {
    const r = await fetch(`${DATA}/${cfg.rankingsFile}?t=${Date.now()}`)
    if (r.ok) return r.json()
  } catch (e) {}
  return null
}

export async function fetchSportDaily(sport) {
  const cfg = getSportConfig(sport)
  if (!cfg?.dailyFile) return null
  try {
    const r = await fetch(`${DATA}/${cfg.dailyFile}?t=${Date.now()}`)
    if (r.ok) return r.json()
  } catch (e) {}
  return null
}

export async function fetchDartsRankings() {
  return fetchSportRankings('darts')
}

export async function fetchDartsDaily() {
  return fetchSportDaily('darts')
}

export async function fetchHockeyRankings() {
  return fetchSportRankings('hockey')
}

export async function fetchHockeyDaily() {
  return fetchSportDaily('hockey')
}

export async function fetchHandballRankings() {
  return fetchSportRankings('handball')
}

export async function fetchHandballDaily() {
  return fetchSportDaily('handball')
}

export async function fetchVolleyballRankings() {
  return fetchSportRankings('volleyball')
}

export async function fetchVolleyballDaily() {
  return fetchSportDaily('volleyball')
}

export async function fetchTennisRankings() {
  return fetchSportRankings('tennis')
}

export async function fetchTennisDaily() {
  return fetchSportDaily('tennis')
}

/**
 * Parse an ISO timestamp string as UTC when it carries no timezone designator.
 * Backend UTC jobs sometimes emit naive ISO strings without a trailing 'Z'.
 */
export function parseUtcTimestampMs(ts) {
  if (!ts) return NaN
  const raw = String(ts).trim()
  if (!raw) return NaN
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
  return Date.parse(hasTz ? raw : `${raw}Z`)
}

export function formatLiveUpdatedTime(ts) {
  const ms = parseUtcTimestampMs(ts)
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString() : '—'
}

export function isLiveEngineOnline(data, thresholdMs = 5 * 60 * 1000) {
  const ms = parseUtcTimestampMs(data?.updated_at)
  return Number.isFinite(ms) && (Date.now() - ms) < thresholdMs
}

/**
 * Fetch a live JSON payload from GitHub Gist without burning REST API IP rate limits:
 *   1. Direct Gist raw CDN URL (no 60 req/hr REST limit, cache-busted by ?t=...)
 *   2. GitHub REST Gist API fallback
 *   3. Local/static fallback URLs (ignoring HTML SPA rewrites)
 */
export async function fetchLiveGistFeed({ gistId, gistFilename, fallbackUrls = [] }) {
  let data = null
  let gistReachable = false

  if (gistId && gistFilename) {
    try {
      const rawRes = await fetch(
        `https://gist.githubusercontent.com/raw/${gistId}/${gistFilename}?t=${Date.now()}`,
        { cache: 'no-store' }
      )
      const contentType = (rawRes.headers.get('content-type') || '').toLowerCase()
      if (rawRes.ok && !contentType.includes('text/html')) {
        data = await rawRes.json()
        gistReachable = true
      }
    } catch (err) {
      console.warn(`Raw Gist fetch error for ${gistFilename}:`, err)
    }

    if (!data) {
      try {
        const apiRes = await fetch(`https://api.github.com/gists/${gistId}`, { cache: 'no-store' })
        if (apiRes.ok) {
          gistReachable = true
          const json = await apiRes.json()
          const content = json.files?.[gistFilename]?.content
          if (content) {
            data = JSON.parse(content)
          }
        }
      } catch (err) {
        console.warn(`Gist API fallback error for ${gistFilename}:`, err)
      }
    }
  }

  if (!data) {
    for (const url of fallbackUrls) {
      try {
        const sep = url.includes('?') ? '&' : '?'
        const res = await fetch(`${url}${sep}t=${Date.now()}`, { cache: 'no-store' })
        const contentType = (res.headers.get('content-type') || '').toLowerCase()
        if (res.ok && !contentType.includes('text/html')) {
          data = await res.json()
          break
        }
      } catch (err) {
        // try next fallback URL
      }
    }
  }

  return { data, gistReachable }
}
