import { useState, useEffect, useMemo, useRef } from 'react'
import { fetchDates, fetchPredictions, fetchLeaderboard, fetchTeamLeaderboard, fetchFibaTrankRatings } from './api'
import { buildBIndexMap, lookupBIndexTeam, evalOverPreset, evalBothUnd, evalWfUnd } from './utils'
import Header from './components/Header'
import Scorecard from './components/Scorecard'
import LeagueGroup from './components/LeagueGroup'
import TeamTracker from './components/TeamTracker'
import LiveDashboard from './components/LiveDashboard'
import PlayerPropsDashboard from './components/PlayerPropsDashboard'
import FibaTrankDashboard from './components/FibaTrankDashboard'
import DartsDashboard from './components/DartsDashboard'

function isWomensLeague(league = '') {
  const l = league.toLowerCase()
  return l.includes('women') || l.includes('woman') || l.includes('ladies') || / w$/.test(l)
}

export function classifyBasketballSegment(country = '', league = '', isWomen = false, home = '', away = '') {
  const c = String(country || '').toUpperCase().trim()
  const l = String(league || '').toUpperCase().trim()
  const h = String(home || '').toUpperCase().trim()
  const a = String(away || '').toUpperCase().trim()

  if (isWomen || l.includes('WOMEN') || l.includes('(W)') || l.includes('WNBA') || l.includes('FEMENIN') || l.includes('FRAUEN') || l.includes('KOBIET') || h.endsWith(' W') || a.endsWith(' W') || h.endsWith(' (W)') || a.endsWith(' (W)')) {
    return 'WOMEN'
  }
  if (l.includes('NBA G LEAGUE') || l.includes('G LEAGUE') || l.includes('G-LEAGUE')) {
    return 'NBA_GLEAGUE'
  }
  if (l.includes('NBA')) {
    return 'NBA_MEN'
  }
  if (l.includes('NCAA') || l.includes('COLLEGE')) {
    return 'NCAA_MEN'
  }
  if (['CHINA', 'SOUTH KOREA', 'PHILIPPINES', 'TAIWAN'].includes(c) || l.includes('CBA') || l.includes('KBL') || l.includes('PBA')) {
    return 'ASIA'
  }
  return 'FIBA_CORE'
}

export function getLeagueSegment(p) {
  if (!p) return 'FIBA_CORE'
  if (p.league_segment && p.league_segment !== 'WOMEN') {
    return p.league_segment
  }
  // If stamped 'WOMEN' or missing, verify via canonical rules to avoid false positives (e.g. 'George Washington', 'Merrimack Warriors')
  return classifyBasketballSegment(p.country, p.league, isWomensLeague(p.league), p.home_team, p.away_team)
}

function isPlayoffGame(stage = '') {
  if (!stage) return false
  const s = String(stage).toLowerCase()
  return s.includes('final') || s.includes('place') || s.includes('playoff') || s.includes('championship')
}

function groupByLeague(predictions, sport) {
  const map = new Map()
  for (const p of predictions) {
    const key = `${p.league_id}||${p.league}||${p.country}`
    if (!map.has(key)) map.set(key, { league: p.league, country: p.country, league_id: p.league_id, games: [] })
    map.get(key).games.push(p)
  }

  if (sport === 'basketball') {
    return [...map.values()].map(group => {
      const consolidatedMap = new Map()
      for (const game of group.games) {
        const fixtureKey = `${game.home_team}||${game.away_team}||${game.time}`
        if (!consolidatedMap.has(fixtureKey)) {
          consolidatedMap.set(fixtureKey, {
            home_team: game.home_team,
            away_team: game.away_team,
            time: game.time,
            league: group.league,
            league_id: group.league_id,
            country: group.country,
            predictions: {}
          })
        }
        const consolidated = consolidatedMap.get(fixtureKey)
        const isAdv = game.model_architecture?.includes('ADVANCED')
        if (isAdv) consolidated.predictions.adv = game
        else consolidated.predictions.srs = game
        // If single record provides dual models (v2 engine), register both so league detection works
        if (game.adv_total != null) consolidated.predictions.adv = game
        if (game.srs_total != null && !consolidated.predictions.srs) consolidated.predictions.srs = game

        // Sync match-level info to top level (status, scores, result, period_scores)
        if (game.status) consolidated.status = game.status
        if (game.actual_home_score !== undefined) consolidated.actual_home_score = game.actual_home_score
        if (game.actual_away_score !== undefined) consolidated.actual_away_score = game.actual_away_score
        if (game.actual_result) consolidated.actual_result = game.actual_result
        if (game.period_scores) consolidated.period_scores = game.period_scores
      }
      return { ...group, games: [...consolidatedMap.values()] }
    })
  }

  return [...map.values()]
}

const LEAGUE_PRIORITY = {
  // Tier 1: Continental (UEFA / CONMEBOL)
  2: 1, 3: 2, 848: 3, 13: 4, 11: 5, 10: 6,

  // Tier 2: Premier League
  39: 10,

  // Tier 3: Elite Europe
  140: 20, 135: 21, 78: 22,

  // Tier 4: Ligue 1 & Major European Sub-Elite + Championship & MLS
  61: 30, 40: 31, 253: 32, 88: 33, 94: 34,

  // Tier 5: Top 5 Domestic Cups
  45: 40, 48: 41, 143: 42, 137: 43, 81: 44, 66: 45, 529: 46,

  // Tier 6: High-End Europe + Russia Premier
  144: 50, 203: 51, 179: 52, 218: 53, 207: 54, 197: 55, 345: 56, 235: 57,

  // Tier 7: Mid-Tier Europe WITH corners/bookings stats (API-confirmed quality)
  119: 60, 113: 61, 103: 62, 210: 63, 285: 64, 106: 65, 283: 66, 89: 67,
  244: 68, 172: 69, 145: 70, 271: 71, 286: 72, 204: 73, 116: 74, 357: 75, 332: 76, 333: 77, 318: 78,

  // Tier 8: Top 5 Second Divisions + Quality 2nd Tiers with stats
  141: 81, 136: 82, 79: 83, 62: 84, 41: 86, 95: 87, 114: 88,

  // Tier 9: Elite Americas (all with corners/bookings stats)
  71: 90, 73: 91, 128: 92, 239: 93, 242: 94, 265: 95, 268: 96, 72: 97, 281: 98, 250: 99, 344: 100, 16: 101,

  // Tier 10: North America
  262: 105, 772: 107, 479: 108,

  // Tier 11: Emerging / Cash Leagues
  307: 112,

  // Tier 12: Asia, Africa & Middle East (with stats coverage)
  98: 120, 292: 121, 188: 122, 169: 123, 288: 124, 301: 125, 305: 126, 233: 127,

  // Tier 13: Lower / Cups / Historical
  254: 133, 237: 134, 252: 135,

  // Tier 14: Regional 2nd Divisions
  134: 140, 236: 141, 42: 142, 46: 143, 80: 144,  // Germany 3. Liga (3rd Tier)

  // Tier 15: Women's Leagues
  549: 150,

  // Tier 16: Regional / State Leagues
  1035: 160, 1232: 161, 1168: 162
}

const WORLD_LEAGUE_PRIORITY = {
  // Senior Global & Continental Tournaments
  1: 1,    // World Cup
  4: 2,    // Euro Championship
  5: 3,    // UEFA Nations League
  8: 4,    // Copa America
  6: 5,    // Africa Cup of Nations
  7: 6,    // AFC Asian Cup
  25: 7,   // Gulf Cup of Nations
  536: 8,  // CONCACAF Nations League
  9: 9,    // Copa Oro (Gold Cup)
  2: 10,   // UEFA Champions League
  3: 11,   // UEFA Europa League
  848: 12, // UEFA Europa Conference League
  531: 13, // UEFA Super Cup
  13: 14,  // Copa Libertadores
  11: 15,  // Copa Sudamericana
  15: 16,  // FIFA Club World Cup
  10: 20,  // Friendlies
  803: 25, // Asian Games
  667: 30, // Friendlies Clubs
  // Youth & Women's International
  33: 40,  // Olympic Games Men
  34: 41,  // Olympic Games Women
  886: 45, // UEFA U17 Championship - Qualification
  771: 46, // COSAFA U20 Championship
  920: 50, // World Cup - U20 - Women
  525: 55, // UEFA Champions League Women
  1191: 56 // UEFA Europa Cup - Women
}

function sortGroups(groups, sortBy, sport = 'football', leaderboard = []) {
  if (sortBy === 'country') {
    return [...groups].sort((a, b) => {
      const aIsWorld = (a.country || '').trim().toUpperCase() === 'WORLD'
      const bIsWorld = (b.country || '').trim().toUpperCase() === 'WORLD'
      if (aIsWorld && !bIsWorld) return -1
      if (!aIsWorld && bIsWorld) return 1
      const cDiff = (a.country || '').localeCompare(b.country || '')
      if (cDiff !== 0) return cDiff
      return (a.league || '').localeCompare(b.league || '')
    })
  }
  if (sortBy === 'time') return [...groups]
  if (sortBy === 'o25') {
    // Sort games within each group by O2.5 desc, then sort groups by their best O2.5
    const sorted = groups.map(g => ({
      ...g,
      games: [...(g.games || [])].sort((a, b) => {
        const ao = (a.match_center || {}).over_2_5_prob ?? 0
        const bo = (b.match_center || {}).over_2_5_prob ?? 0
        return bo - ao
      })
    }))
    return sorted.sort((a, b) => {
      const best = g => Math.max(...(g.games || []).map(x => (x.match_center || {}).over_2_5_prob ?? 0))
      return best(b) - best(a)
    })
  }

  // Football Smart Competition Sort: Top tiers & marquee pinned, rest sorted by BTTS Edge/ROI
  if (sport === 'football') {
    const lbMap = new Map()
    for (const entry of (leaderboard || [])) {
      if (entry.league_id) lbMap.set(entry.league_id, entry)
      if (entry.name) lbMap.set(entry.name, entry)
    }

    const PINNED_LEAGUE_IDS = new Set([
      // UEFA & CONMEBOL Continental
      2, 3, 848, 531, 13, 11, 10,
      // European First Divisions (Top Flights)
      39, 140, 135, 78, 61, 88, 94,   // England, Spain, Italy, Germany, France, Netherlands, Portugal
      144, 203, 179, 218, 207, 197, 345, 235, // Belgium, Turkey, Scotland, Austria, Switzerland, Greece, Czech, Russia
      119, 113, 103, 210, 106, 283, 333, 271, 244, 172, 286, 116, 357, 332, 318, // Denmark, Sweden, Norway, Croatia, Poland, Romania, Ukraine, Hungary, Finland, Bulgaria, Serbia, Belarus, Ireland, Slovakia, Cyprus
      // Major Domestic Cups
      45, 48, 143, 137, 81, 66, 529,
      // Pinned Key Leagues
      40,  // England Championship
      253  // USA Major League Soccer
    ])

    const isPinned = (lid, prio) => PINNED_LEAGUE_IDS.has(lid)

    const computeRankScore = (g) => {
      const isWorld = (g.country || '').trim().toUpperCase() === 'WORLD'
      if (isWorld) {
        const wprio = WORLD_LEAGUE_PRIORITY[g.league_id] || 100
        return 200000 - wprio
      }

      const prio = LEAGUE_PRIORITY[g.league_id] || 999
      if (isPinned(g.league_id, prio)) {
        return 100000 - prio
      }

      const nameKey = `${(g.country || '').toUpperCase()} — ${(g.league || '').toUpperCase()}`
      const stats = lbMap.get(g.league_id) || lbMap.get(nameKey)
      if (stats && stats.btts_plays >= 5) {
        const roi = stats.btts_roi ?? 0.0
        const hit = stats.btts_hit_rate ?? 0.0
        if (roi > 0) {
          return 10000 + (roi * 100.0) + hit
        } else {
          return (roi * 100.0) + hit
        }
      }
      return 5000 - prio
    }

    return [...groups].sort((a, b) => {
      const scoreDiff = computeRankScore(b) - computeRankScore(a)
      if (scoreDiff !== 0) return scoreDiff
      return (a.league || '').localeCompare(b.league || '')
    })
  }

  // Basketball: Rank by Model Edge Tier (TIER_S -> TIER_A -> ... -> TIER_F), then Shrunk Score, then global priority
  const lbMap = new Map()
  for (const entry of (leaderboard || [])) {
    if (entry.league_id != null) lbMap.set(entry.league_id, entry)
    if (entry.name) lbMap.set(entry.name, entry)
  }
  const TIER_RANK = { TIER_S: 0, TIER_A: 1, TIER_B: 2, UNPROVEN: 3, MODEL_ONLY: 4, TIER_C: 5, TIER_F: 6 }
  const getGroupRank = (g) => {
    const nameKey = `${(g.country || '').toUpperCase()} — ${(g.league || '').toUpperCase()}`
    const st = lbMap.get(g.league_id) || lbMap.get(nameKey)
    const tier = st?.league_tier || g.games?.[0]?.league_tier || 'UNPROVEN'
    const score = st?.shrunk_edge_score ?? g.games?.[0]?.league_edge_score ?? 0
    return { rank: TIER_RANK[tier] ?? 3, score }
  }
  return [...groups].sort((a, b) => {
    const ra = getGroupRank(a)
    const rb = getGroupRank(b)
    if (ra.rank !== rb.rank) return ra.rank - rb.rank
    if (rb.score !== ra.score) return rb.score - ra.score
    const aPrio = LEAGUE_PRIORITY[a.league_id] || 999
    const bPrio = LEAGUE_PRIORITY[b.league_id] || 999
    if (aPrio !== bPrio) return aPrio - bPrio
    return (a.league || '').localeCompare(b.league || '')
  })
}


// Helper to look up team stats from leaderboard
function getTeamBufferStats(teamName, leagueId, teamLbMap, teamLeaderboard) {
  if (!teamName) return { hitRate: null, games: 0 }
  const key = `${leagueId}__${teamName.toLowerCase().trim()}`
  let entry = teamLbMap ? teamLbMap.get(key) : null
  if (!entry && leagueId >= 11600 && leagueId <= 11699 && teamLbMap) {
    entry = teamLbMap.get(`116__${teamName.toLowerCase().trim()}`)
  }
  if (!entry && leagueId >= 42300 && leagueId <= 42399 && teamLbMap) {
    entry = teamLbMap.get(`423__${teamName.toLowerCase().trim()}`)
  }
  if (!entry && Array.isArray(teamLeaderboard)) {
    const nameLower = teamName.toLowerCase().trim()
    entry = teamLeaderboard.find(t => (t.league_id === leagueId || (leagueId >= 11600 && leagueId <= 11699 && t.league_id === 116) || (leagueId >= 42300 && leagueId <= 42399 && t.league_id === 423)) && (
      (t.name || '').toLowerCase().trim() === nameLower ||
      (t.name || '').toLowerCase().includes(nameLower) ||
      nameLower.includes((t.name || '').toLowerCase().trim())
    ))
  }
  if (entry) {
    return {
      hitRate: entry.flat_floor_rate ?? null,
      games: entry.flat_floor_total ?? entry.graded_totals ?? 0
    }
  }
  return { hitRate: null, games: 0 }
}

export function computeBufferHitRateRating(p, teamLbMap, teamLeaderboard) {
  if (p.buffer_tier) {
    return { score: p.buffer_score ?? 0, tier: p.buffer_tier, weightedHitRate: p.weighted_hit_rate }
  }

  const hStats = getTeamBufferStats(p.home_team, p.league_id, teamLbMap, teamLeaderboard)
  const aStats = getTeamBufferStats(p.away_team, p.league_id, teamLbMap, teamLeaderboard)

  const hrA = aStats.hitRate
  const hrH = hStats.hitRate
  const gamesA = aStats.games || (p.graded_a ?? 0)
  const gamesH = hStats.games || (p.graded_h ?? 0)

  if (hrA == null || hrH == null || gamesA === 0 || gamesH === 0) {
    return { score: 8, weightedHitRate: null, tier: '[UNTRACKED]', minGames: Math.min(gamesA, gamesH) }
  }

  const lowerHr = Math.min(hrA, hrH)
  const higherHr = Math.max(hrA, hrH)
  const weightedHr = (0.6 * lowerHr) + (0.4 * higherHr)

  let baseScore = 0
  if (weightedHr >= 0.80) baseScore = 50
  else if (weightedHr >= 0.65) baseScore = 33
  else if (weightedHr >= 0.50) baseScore = 16
  else baseScore = 0

  const minGames = Math.min(gamesA, gamesH)
  let score = 0
  if (minGames >= 5) score = baseScore
  else if (minGames === 4) score = Math.floor(baseScore * 0.8)
  else if (minGames === 3) score = Math.floor(baseScore * 0.6)
  else score = Math.min(15, Math.floor(baseScore * 0.3))

  let tier = '[AVOID]'
  if (score >= 40) tier = '[ELITE BUFFER]'
  else if (score >= 28) tier = '[STRONG BUFFER]'
  else if (score >= 16) tier = '[NEUTRAL]'
  else if (score > 0) tier = '[MARGINAL]'

  return { score, weightedHitRate: weightedHr, tier, minGames }
}

export function getSmartEdgeInfo(p, teamLbMap, teamLeaderboard) {
  // If backend already stamped smart_edge object with full trigger info, return it
  if (p.smart_edge && p.smart_edge.signal && p.smart_edge.trigger) {
    return p.smart_edge
  }

  const seg = getLeagueSegment(p)
  const segLabel = p.league_segment_label || (
    seg === 'NBA_MEN' ? 'NBA Men (48m)' :
      seg === 'NCAA_MEN' ? 'NCAA Men (College)' :
        seg === 'NBA_GLEAGUE' ? 'NBA G-League' :
          seg === 'ASIA' ? 'Asian Leagues' :
            seg === 'WOMEN' ? "Women's Basketball" : 'FIBA Core (40m)'
  )

  // ROUTE 1: WOMEN & ASIA -> Parked from Smart Edge
  if (seg === 'WOMEN' || seg === 'ASIA') {
    return null
  }

  // Dual-model and market metrics
  let mkt = p.market_total
  if (mkt === 145.5 || mkt === 230.0 || mkt === 0) mkt = null
  else if (mkt != null) mkt = Number(mkt)

  const advTot = p.adv_total != null ? Number(p.adv_total) : null
  const srsTot = p.srs_total != null ? Number(p.srs_total) : null

  let advEdge = p.adv_edge != null ? Number(p.adv_edge) : null
  let srsEdge = p.srs_edge != null ? Number(p.srs_edge) : null

  if (mkt != null) {
    if (advEdge == null && advTot != null) advEdge = Math.round((advTot - mkt) * 10) / 10
    if (srsEdge == null && srsTot != null) srsEdge = Math.round((srsTot - mkt) * 10) / 10
  }

  let div = p.model_divergence != null ? Number(p.model_divergence) : null
  if (div == null && advTot != null && srsTot != null) {
    div = Math.round(Math.abs(advTot - srsTot) * 10) / 10
  }

  let agreement = p.model_agreement
  if (!agreement && advEdge != null && srsEdge != null) {
    if (advEdge < 0 && srsEdge < 0) agreement = 'CONFIRMED_UNDER'
    else if (advEdge > 0 && srsEdge > 0) agreement = 'CONFIRMED_OVER'
    else if ((advEdge > 0 && srsEdge < 0) || (advEdge < 0 && srsEdge > 0)) agreement = 'DISCORDANT'
  }

  const band = (p.confidence_score_band || '').trim()
  const buf = computeBufferHitRateRating(p, teamLbMap, teamLeaderboard)
  const isStrongBuffer = ['[ELITE BUFFER]', '[STRONG BUFFER]'].includes(buf?.tier)
  const isSmartOver = isStrongBuffer && ['[LOW]', '[AVOID]'].includes(band)

  // ROUTE 2: NBA MEN (48-Min High-Pace Over, Unders strictly disabled due to 40% failure)
  if (seg === 'NBA_MEN') {
    if (isSmartOver || (advEdge != null && advEdge >= 3.0 && srsEdge != null && srsEdge >= 3.0)) {
      return {
        signal: 'OVER',
        tier: 'ELITE',
        recommendation: 'BET FULL-TIME OVER',
        win_rate: '66.7% WR',
        tag: '📈 Smart Over',
        trigger: 'NBA_PACE_OVER',
        trigger_label: '48-Min High-Pace Scoring Lead',
        segment: seg,
        segment_label: segLabel,
        buffer_tier: buf?.tier,
        confidence_band: band,
        model_agreement: agreement,
        model_divergence: div,
      }
    }
    return null
  }

  // ROUTE 3: NCAA MEN (College High-Line Under Discipline)
  if (seg === 'NCAA_MEN') {
    const isAdvOSrsU = advEdge != null && srsEdge != null && advEdge > 0 && srsEdge < 0
    if (isAdvOSrsU && band !== '[MODERATE]' && ((div != null && div >= 3.1) || band === '[SOLID]')) {
      return {
        signal: 'UNDER',
        tier: 'ULTRA',
        recommendation: 'BET FULL-TIME UNDER',
        win_rate: '80%+ WR',
        tag: '📉 Smart Under',
        trigger: 'NCAA_DISCORDANT_UNDER',
        trigger_label: 'NCAA Discordant SRS Under',
        segment: seg,
        segment_label: segLabel,
        buffer_tier: buf?.tier || '[UNTRACKED]',
        confidence_band: band,
        model_agreement: agreement,
        model_divergence: div,
      }
    }
    if (agreement === 'CONFIRMED_UNDER' && band !== '[LOW]' && !isSmartOver) {
      return {
        signal: 'UNDER',
        tier: 'ELITE',
        recommendation: 'BET FULL-TIME UNDER',
        win_rate: '65.7% WR',
        tag: '📉 Smart Under',
        trigger: 'NCAA_COLLEGE_UNDER',
        trigger_label: 'College High-Line Under Discipline',
        segment: seg,
        segment_label: segLabel,
        buffer_tier: buf?.tier || '[UNTRACKED]',
        confidence_band: band,
        model_agreement: agreement,
        model_divergence: div,
      }
    }
    return null
  }

  // ROUTE 4: NBA G-LEAGUE (Fade Inflated 230+ Lines)
  if (seg === 'NBA_GLEAGUE') {
    if (mkt != null && mkt >= 228.0 && (srsEdge == null || srsEdge <= 0 || advEdge == null || advEdge <= 0)) {
      return {
        signal: 'UNDER',
        tier: 'ELITE',
        recommendation: 'BET FULL-TIME UNDER',
        win_rate: '73.7% WR',
        tag: '📉 Smart Under',
        trigger: 'GLEAGUE_INFLATED_UNDER',
        trigger_label: 'Developmental Inflated Line Fade',
        segment: seg,
        segment_label: segLabel,
        buffer_tier: buf?.tier,
        confidence_band: band,
        model_agreement: agreement,
        model_divergence: div,
      }
    }
    return null
  }

  // ROUTE 5: FIBA CORE (Proven 4-Path System)
  const isAdvOSrsU = advEdge != null && srsEdge != null && advEdge > 0 && srsEdge < 0
  const isDiscordantSrsUnder = isAdvOSrsU && band !== '[MODERATE]' && ((div != null && div >= 3.1) || band === '[SOLID]')

  if (isDiscordantSrsUnder) {
    return {
      signal: 'UNDER',
      tier: 'ULTRA',
      recommendation: 'BET FULL-TIME UNDER',
      win_rate: '87.5% WR',
      tag: '📉 Smart Under',
      trigger: 'DISCORDANT_SRS_UNDER',
      trigger_label: 'Discordant SRS Dominance (ADV Over / SRS Under)',
      segment: seg,
      segment_label: segLabel,
      buffer_tier: buf?.tier || '[UNTRACKED]',
      confidence_band: band,
      model_agreement: agreement,
      model_divergence: div,
    }
  }

  if (isSmartOver) {
    return {
      signal: 'OVER',
      tier: 'STANDARD',
      recommendation: 'BET FULL-TIME OVER',
      win_rate: '61% – 70%',
      tag: '📈 Smart Over',
      trigger: 'BUFFER_SCORING_LEAD',
      trigger_label: 'Scoring Ceiling Rebound (Low/Avoid Conf)',
      segment: seg,
      segment_label: segLabel,
      buffer_tier: buf?.tier,
      confidence_band: band,
      model_agreement: agreement,
      model_divergence: div,
    }
  }

  const isDualConsensusUnder = agreement === 'CONFIRMED_UNDER' && band !== '[LOW]' && (['[SOLID]', '[MODERATE]'].includes(band) || (div != null && div >= 5.0 && div <= 10.0))

  if (isDualConsensusUnder) {
    return {
      signal: 'UNDER',
      tier: 'ELITE',
      recommendation: 'BET FULL-TIME UNDER',
      win_rate: '76% WR',
      tag: '📉 Smart Under',
      trigger: 'DUAL_CONSENSUS_UNDER',
      trigger_label: 'Dual Model Consensus (CONFIRMED_UNDER)',
      segment: seg,
      segment_label: segLabel,
      buffer_tier: buf?.tier || '[UNTRACKED]',
      confidence_band: band,
      model_agreement: agreement,
      model_divergence: div,
    }
  }

  if (p.smart_edge && p.smart_edge.signal) {
    return p.smart_edge
  }

  return null
}

function filterPredictions(predictions, decision, outcome, country, drawMin, sport, leaderboard = [], maxMape = 100, filterBttsHitRate = 0, filterWomen = 'all', hidePlayoffs = false, smartEdgeFilter = false, teamLeaderboard = [], filterCorner = 'all', filterO25 = 0, filterConfidence = 'all', filterSignal = 'all', filterDragDown = false, filterBuffer = 'all', filterShots = 'all', filterSDI = 'all', filterNormalEdge = 'all', filterHsh = 'all', filterMinGames = 0, filterSegment = 'all', filterCreator = 'all', filterLeagueTier = 'all', filterVolatility = 'all', filterOverPreset = 'all', bIndexMap = null, filterUnderPreset = 'all', filterMc = 'all') {
  // Pre-build O(1) lookup map for team leaderboard
  const teamLbMap = new Map(teamLeaderboard.map(t => [`${t.league_id}__${(t.name || '').toLowerCase()}`, t]))
  return predictions.filter(p => {
    if (hidePlayoffs && isPlayoffGame(p.stage)) return false
    if (filterWomen === 'women' && !isWomensLeague(p.league)) return false
    if (filterWomen === 'men' && isWomensLeague(p.league)) return false

    // League Segment Filter (Basketball only)
    if (sport === 'basketball' && filterSegment !== 'all') {
      const seg = getLeagueSegment(p)
      if (seg !== filterSegment) return false
    }
    // Sport-specific decision mapping
    const pDecision = sport === 'football' ? p.btts_decision : p.decision
    if (decision !== 'all') {
      if (sport === 'basketball') {
        const mkt = p.market_total
        const mdl = p.model_total
        const mbet = p.mbet_threshold || 6.5
        const diff = (mkt && mdl && mkt > 50) ? (mdl - mkt) : 0
        const absDiff = Math.abs(diff)

        // High MBET: edge >= mbet + 1.5
        const isHighEdge = (absDiff >= (mbet + 1.5)) || p.confidence === 'HIGH'
        const isHighUnder = isHighEdge && (pDecision === 'PLAY UNDER' || (mkt - mdl) >= (mbet + 1.5))
        const isHighOver = isHighEdge && (pDecision === 'PLAY OVER' || (mdl - mkt) >= (mbet + 1.5))

        // Solid MBET: mbet <= edge < mbet + 1.5
        const isSolidEdge = (absDiff >= mbet && absDiff < (mbet + 1.5)) || p.confidence === 'SOLID'
        const isSolidUnder = isSolidEdge && (pDecision === 'PLAY UNDER' || ((mkt - mdl) >= mbet && (mkt - mdl) < (mbet + 1.5)))
        const isSolidOver = isSolidEdge && (pDecision === 'PLAY OVER' || ((mdl - mkt) >= mbet && (mdl - mkt) < (mbet + 1.5)))

        // All MBET Qualified: edge >= mbet
        const isQualUnder = isHighUnder || isSolidUnder
        const isQualOver = isHighOver || isSolidOver
        const isQualPlay = isQualUnder || isQualOver

        if (decision === 'all_mbet' || decision === 'plays_all') {
          if (!isQualPlay) return false
        } else if (decision === 'plays' || decision === 'plays_high') {
          if (!isHighOver && !isHighUnder) return false
        } else if (decision === 'solid' || decision === 'plays_solid') {
          if (!isSolidOver && !isSolidUnder) return false
        } else if (decision === 'PLAY UNDER' || decision === 'HIGH_UNDER') {
          if (!isHighUnder) return false
        } else if (decision === 'PLAY OVER' || decision === 'HIGH_OVER') {
          if (!isHighOver) return false
        } else if (decision === 'ALL_UNDER') {
          if (!isQualUnder) return false
        } else if (decision === 'ALL_OVER') {
          if (!isQualOver) return false
        } else if (decision === 'SOLID_UNDER') {
          if (!isSolidUnder) return false
        } else if (decision === 'SOLID_OVER') {
          if (!isSolidOver) return false
        } else if (decision === 'PASS') {
          if (isQualPlay) return false
        } else if (pDecision !== decision) {
          return false
        }
      } else if (pDecision !== decision) {
        return false
      }
    }
    if (outcome !== 'all' && p.outcome_decision && !p.outcome_decision.startsWith(outcome)) return false
    if (outcome !== 'all' && !p.outcome_decision) return false

    if (country !== 'all' && p.country !== country) return false
    if (sport === 'football' && drawMin !== 0) {
      if (drawMin === -1) {
        // Smart Draw Mode (100% Pure Mathematics - Zero Bookmaker Dependency):
        // 1. High-Draw Environment: ELITE/HIGH draw tier league or draw_value_flag
        // 2. Model Draw Support: Model Draw >= 28%
        // 3. Low Expected Goals: Match Total xG <= 2.8
        // 4. Mathematical Parity / Deadlock: Neither team has > 45% model win probability
        const stats = leaderboard.find(x => (p.league_id && x.league_id === p.league_id) || x.name === `${p.country?.toUpperCase()} — ${p.league?.toUpperCase()}`)
        const isHighDrawLeague = p.is_high_draw_league === true || (stats && (stats.draw_tier === 'ELITE' || stats.draw_tier === 'HIGH' || (stats.regressed_draw_rate || 0) >= 27.0 || (stats.raw_draw_rate || 0) >= 28.5))
        const isDrawValue = p.draw_value_flag === true
        const modelDrawProb = p.draw_prob_1x2 ?? p.draw_prob ?? 0
        if (!(isHighDrawLeague || isDrawValue) || modelDrawProb < 28.0) return false

        // Rule 1: Low projected total goals (xG <= 2.8)
        const xgTotal = p.xg_total ?? ((p.xg_home ?? 0) + (p.xg_away ?? 0))
        if (xgTotal > 2.8) return false

        // Rule 2: Mathematical Parity / Deadlock (neither team favored > 45%)
        const hProb = p.home_win_prob ?? 0
        const aProb = p.away_win_prob ?? 0
        if (hProb > 45.0 || aProb > 45.0) return false
      } else {
        const modelDrawProb = p.draw_prob_1x2 ?? p.draw_prob ?? 0
        if (modelDrawProb < drawMin) return false
      }
    }

    if (sport === 'football' && filterShots !== 'all') {
      const shots = p.shots || {}
      const shTier = shots.shots_confidence_tier || ''
      const sotTier = shots.sot_confidence_tier || ''
      const sc = shots.shots_call || ''
      const sotc = shots.sot_call || ''
      if (filterShots === 'elite') {
        if (shTier !== '[ELITE SHOTS]') return false
      } else if (filterShots === 'strong') {
        if (!['[ELITE SHOTS]', '[STRONG SHOTS]'].includes(shTier)) return false
      } else if (filterShots === 'solid') {
        if (!['[ELITE SHOTS]', '[STRONG SHOTS]', '[SOLID SHOTS]'].includes(shTier)) return false
      } else if (filterShots === 'sot_elite') {
        if (sotTier !== '[ELITE SOT]') return false
      } else if (filterShots === 'sot_all') {
        if (!sotc || sotc === 'PASS') return false
      } else if (filterShots === 'plays') {
        if ((!sc || sc === 'PASS') && (!sotc || sotc === 'PASS')) return false
      }
    }

    if (sport === 'football' && filterCorner !== 'all') {
      const c = p.corners || {}
      const expCorners = c.exp_total_corners ?? c.exp_total
      if (filterCorner === 'plays') {
        if (c.corner_call !== 'YES' && c.corner_call !== 'NO') return false
      } else if (filterCorner === 'over') {
        if (!(c.corner_call === 'YES' && (c.corner_call_line || '').includes('OVER'))) return false
      } else if (filterCorner === 'under') {
        if (!(c.corner_call === 'NO' && (c.corner_call_line || '').includes('UNDER'))) return false
      } else if (filterCorner === 'exp_high') {
        if (expCorners == null || expCorners < 10.5) return false
      } else if (filterCorner === 'exp_low') {
        if (expCorners == null || expCorners >= 9.5) return false
      }
    }

    if (sport === 'football' && filterBttsHitRate > 0) {
      // Filter 1: Poisson model probability >= selected threshold
      if ((p.btts_prob ?? 0) < filterBttsHitRate) return false

      // Filter 2: Team model accuracy (enforced when team leaderboard is loaded)
      // Requires at least ONE team to have >= 3 graded games on record.
      // If either team has >= 3 graded games, accuracy must be >= 70%.
      if (teamLbMap.size > 0) {
        const TEAM_MIN_PLAYS = 3
        const TEAM_HIT_RATE = filterBttsHitRate
        const homeStats = teamLbMap.get(`${p.league_id}__${(p.home_team || '').toLowerCase()}`)
        const awayStats = teamLbMap.get(`${p.league_id}__${(p.away_team || '').toLowerCase()}`)
        const hPlays = homeStats?.btts_plays ?? 0
        const aPlays = awayStats?.btts_plays ?? 0
        const hRate = homeStats?.btts_hit_rate ?? 100
        const aRate = awayStats?.btts_hit_rate ?? 100

        // Must have at least one team with >= 3 games on record
        if (hPlays < TEAM_MIN_PLAYS && aPlays < TEAM_MIN_PLAYS) return false

        // If either team has >= 3 games, accuracy must meet threshold
        if (hPlays >= TEAM_MIN_PLAYS && hRate < TEAM_HIT_RATE) return false
        if (aPlays >= TEAM_MIN_PLAYS && aRate < TEAM_HIT_RATE) return false
      }
    }

    if (sport === 'football' && filterO25 > 0) {
      const o25Prob = (p.match_center || {}).over_2_5_prob ?? p.over_2_5_prob ?? 0
      if (o25Prob < filterO25) return false
    }

    if (sport === 'football' && filterHsh !== 'all') {
      const hsh = p.hsh || {}
      const dec = hsh.hsh_decision || p.hsh_decision
      if (filterHsh === 'plays') {
        if (!dec || dec === 'PASS') return false
      } else if (filterHsh === '2h') {
        if (dec !== '2H') return false
      } else if (filterHsh === '1h') {
        if (dec !== '1H') return false
      }
    }

    // Standalone Minimum Games / Sample Filter (Basketball & Football)
    // Uses current-season matches played (match_center.statsH/A.played) as the primary source,
    // since graded_h/graded_a reflect all-time historical audit count — not the current season.
    if (filterMinGames > 0) {
      if (sport === 'basketball') {
        const gamesH = p.match_center?.statsH?.played ?? p.graded_h ?? 0
        const gamesA = p.match_center?.statsA?.played ?? p.graded_a ?? 0
        if (gamesH < filterMinGames || gamesA < filterMinGames) return false
      } else if (sport === 'football') {
        const gamesH = p.match_center?.statsH?.played ?? p.home_stats?.played ?? 0
        const gamesA = p.match_center?.statsA?.played ?? p.away_stats?.played ?? 0
        if (gamesH < filterMinGames || gamesA < filterMinGames) return false
      }
    }

    // MAPE Filter -- league-level accuracy check (Basketball only)
    if (sport === 'basketball' && maxMape < 100) {
      const stats = leaderboard.find(x => (p.league_id && x.league_id === p.league_id) || x.name === `${p.country?.toUpperCase()} — ${p.league?.toUpperCase()}`)
      if (!stats) return false
      const isAdv = p.model_architecture?.includes('ADVANCED')
      const targetStats = isAdv ? stats.adv : stats.srs
      if (!targetStats || targetStats.graded_totals === 0) return false
      if (targetStats.mape > maxMape) return false
    }

    // League Edge Tier Filter -- model O/U performance rank (Basketball only)
    if (sport === 'basketball' && filterLeagueTier !== 'all') {
      const stats = leaderboard.find(x => (p.league_id && x.league_id === p.league_id) || x.name === `${p.country?.toUpperCase()} — ${p.league?.toUpperCase()}`)
      const lTier = p.league_tier || stats?.league_tier || 'UNPROVEN'
      if (filterLeagueTier === 's' && lTier !== 'TIER_S') return false
      if (filterLeagueTier === 'sa' && !['TIER_S', 'TIER_A'].includes(lTier)) return false
      if (filterLeagueTier === 'sab' && !['TIER_S', 'TIER_A', 'TIER_B'].includes(lTier)) return false
      if (filterLeagueTier === 'no_fade' && lTier === 'TIER_F') return false
    }

    // Confidence Band Filter -- per-matchup (Basketball only)
    if (sport === 'basketball' && filterConfidence !== 'all') {
      const band = (p.confidence_score_band || '').trim()
      if (filterConfidence === '[MODERATE]+') {
        if (!['[ELITE]', '[HIGH]', '[SOLID]', '[MODERATE]'].includes(band)) return false
      } else if (filterConfidence === '[SOLID]+') {
        if (!['[ELITE]', '[HIGH]', '[SOLID]'].includes(band)) return false
      } else if (filterConfidence === '[HIGH]+') {
        if (!['[ELITE]', '[HIGH]'].includes(band)) return false
      } else {
        if (band !== filterConfidence) return false
      }
      // Enforce min_graded >= 3 (consistent with backend confidence engine default)
      const gradedH = p.graded_h ?? 0
      const gradedA = p.graded_a ?? 0
      if (gradedH < 3 || gradedA < 3) return false
    }

    // Historical Buffer Hit Rate Filter (-5 pt buffer floor, Basketball only)
    if (sport === 'basketball' && filterBuffer !== 'all') {
      const buf = computeBufferHitRateRating(p, teamLbMap, teamLeaderboard)
      if (filterBuffer === '[STRONG]+') {
        if (!['[ELITE BUFFER]', '[STRONG BUFFER]'].includes(buf.tier)) return false
      } else if (filterBuffer === '[ELITE BUFFER]') {
        if (buf.tier !== '[ELITE BUFFER]') return false
      } else if (filterBuffer === '[STRONG BUFFER]') {
        if (buf.tier !== '[STRONG BUFFER]') return false
      } else if (filterBuffer === '[NEUTRAL]') {
        if (buf.tier !== '[NEUTRAL]') return false
      } else if (filterBuffer === '[MARGINAL]') {
        if (buf.tier !== '[MARGINAL]') return false
      } else if (filterBuffer === '[AVOID]') {
        if (buf.tier !== '[AVOID]') return false
      }

      // Enforce min_graded >= 3
      const gradedH = p.graded_h ?? 0
      const gradedA = p.graded_a ?? 0
      if (gradedH < 3 || gradedA < 3) return false
    }

    // Smart Edge Filter (Basketball only)
    // Historical Audit Restructure:
    // 1. Strong+ Buffer + Solid / High / Elite Confidence ==> 📉 BET FULL-TIME UNDER (58% – 64% WR)
    // 2. Strong+ Buffer + Low / Avoid Confidence          ==> 📈 BET FULL-TIME OVER  (61% – 70% WR)
    if (sport === 'basketball' && smartEdgeFilter && smartEdgeFilter !== 'off') {
      const se = getSmartEdgeInfo(p, teamLbMap, teamLeaderboard)
      if (!se) return false

      if (smartEdgeFilter === 'under' && se.signal !== 'UNDER') return false
      if (smartEdgeFilter === 'over' && se.signal !== 'OVER') return false
    }
    // Clash / Shootout Signal Filter (Basketball only)
    if (sport === 'basketball' && filterSignal === 'clash') {
      if (!p.is_clash) return false
    } else if (sport === 'basketball' && filterSignal === 'shootout') {
      if (!p.is_shootout) return false
    }
    // B-INDEX Over Preset Filter (Basketball only)
    if (sport === 'basketball' && filterOverPreset !== 'all') {
      const th = lookupBIndexTeam(bIndexMap, p.league_id, p.home_team)
      const ta = lookupBIndexTeam(bIndexMap, p.league_id, p.away_team)
      const check = evalOverPreset(th, ta, filterOverPreset)
      if (!check?.match) return false
    }
    // B-INDEX Under Preset Filter (Basketball only: Both UND >= 60, Both UND >= 70, or Pure B-INDEX WF UND Avg >= 70)
    if (sport === 'basketball' && filterUnderPreset !== 'all') {
      const th = lookupBIndexTeam(bIndexMap, p.league_id, p.home_team)
      const ta = lookupBIndexTeam(bIndexMap, p.league_id, p.away_team)
      if (filterUnderPreset === 'wf_und') {
        const check = evalWfUnd(th, ta, 70)
        if (!check?.match) return false
      } else {
        const check = evalBothUnd(th, ta, Number(filterUnderPreset))
        if (!check?.match) return false
      }
    }
    // Student-t Monte Carlo Cycle Filter (Basketball only)
    if (sport === 'basketball' && filterMc !== 'all') {
      const mc = p.mc_sim
      if (!mc) return false
      if (filterMc === 'ml_70') {
        if (Math.max(mc.win_home_pct || 0, mc.win_away_pct || 0) < 70) return false
      } else if (filterMc === 'ml_65') {
        if (Math.max(mc.win_home_pct || 0, mc.win_away_pct || 0) < 65) return false
      } else if (filterMc === 'htft_65') {
        const ht = mc.ht_ft_double
        if (!ht || Math.max(ht.home_ht_ft_pct || 0, ht.away_ht_ft_pct || 0) < 65) return false
      } else if (filterMc === 'halves_70') {
        const wb = mc.win_both_halves
        if (!wb || Math.max(wb.home_pct || 0, wb.away_pct || 0) < 70) return false
      }
    }
    // SDI & Creator Dependency Filters (Basketball only) — strictly read from prediction JSON
    if (sport === 'basketball') {
      const sdiH = p.sdiH || p.match_center?.sdiH || null
      const sdiA = p.sdiA || p.match_center?.sdiA || null

      if (filterSDI !== 'all') {
        const hRisk = sdiH?.risk
        const aRisk = sdiA?.risk
        if (filterSDI === 'balanced') {
          // Both teams must be GREEN (low scoring concentration)
          if (!hRisk || !aRisk || hRisk !== 'GREEN' || aRisk !== 'GREEN') return false
        } else if (filterSDI === 'green') {
          // At least one team GREEN (low scoring concentration)
          if (hRisk !== 'GREEN' && aRisk !== 'GREEN') return false
        } else if (filterSDI === 'volatile') {
          // At least one team RED (high star dependency)
          if (hRisk !== 'RED' && aRisk !== 'RED') return false
        } else if (filterSDI === 'no_data') {
          // Only show games where NEITHER team has SDI data yet
          if (hRisk || aRisk) return false
        } else {
          // Exact tier: at least one team must match (GREEN / AMBER / RED)
          const tier = filterSDI.toUpperCase()
          if (hRisk !== tier && aRisk !== tier) return false
        }
      }

      if (filterCreator !== 'all') {
        const hCR = sdiH?.playmaker_risk || null
        const aCR = sdiA?.playmaker_risk || null
        if (filterCreator === 'low') {
          // Both teams LOW (balanced playmaking)
          if (hCR !== 'LOW' || aCR !== 'LOW') return false
        } else if (filterCreator === 'low_either') {
          // At least one team LOW
          if (hCR !== 'LOW' && aCR !== 'LOW') return false
        } else if (filterCreator === 'high') {
          // At least one team HIGH creator dependency
          if (hCR !== 'HIGH' && aCR !== 'HIGH') return false
        } else if (filterCreator === 'high_both') {
          // Both teams HIGH creator dependency
          if (hCR !== 'HIGH' || aCR !== 'HIGH') return false
        } else if (filterCreator === 'no_data') {
          // Only games with no playmaker data
          if (hCR || aCR) return false
        } else {
          // Exact tier match (LOW / MODERATE / HIGH) — at least one team
          const tier = filterCreator.toUpperCase()
          if (hCR !== tier && aCR !== tier) return false
        }
      }
    }

    // Normal (Raw) Edge Filter (Basketball only)
    if (sport === 'basketball' && filterNormalEdge !== 'all') {
      const mkt = p.market_total
      const mdl = p.model_total
      const edge = p.edge != null ? p.edge : (mkt && mdl && mkt > 50 ? Math.round((mdl - mkt) * 10) / 10 : null)
      if (edge == null) return false

      const absEdge = Math.abs(edge)

      if (filterNormalEdge === 'positive') {
        if (edge <= 0) return false
      } else if (filterNormalEdge === 'negative') {
        if (edge >= 0) return false
      } else if (filterNormalEdge === '5') {
        if (absEdge < 5.0) return false
      } else if (filterNormalEdge === '10') {
        if (absEdge < 10.0) return false
      } else if (filterNormalEdge === '15') {
        if (absEdge < 15.0) return false
      } else if (filterNormalEdge === 'close_6') {
        if (absEdge > 6.0) return false
      } else if (filterNormalEdge === 'close_3') {
        if (absEdge > 3.0) return false
      }
    }

    // Team Scoring Volatility Shading Filter (Basketball only; < 14.8 Green, <= 16.6 Blue, > 16.6 Volatile)
    if (sport === 'basketball' && filterVolatility !== 'all') {
      const vh = p.home_team_volatility
      const va = p.away_team_volatility
      if (filterVolatility === 'both_green') {
        if (vh == null || va == null || Math.max(vh, va) >= 14.8) return false
      } else if (filterVolatility === 'both_stable') {
        if (vh == null || va == null || Math.max(vh, va) > 16.6) return false
      } else if (filterVolatility === 'any_green') {
        if (!((vh != null && vh < 14.8) || (va != null && va < 14.8))) return false
      } else if (filterVolatility === 'any_stable') {
        if (!((vh != null && vh <= 16.6) || (va != null && va <= 16.6))) return false
      } else if (filterVolatility === 'mixed') {
        if (vh == null || va == null || Math.min(vh, va) > 16.6 || Math.max(vh, va) <= 16.6) return false
      } else if (filterVolatility === 'both_volatile') {
        if (vh == null || va == null || Math.min(vh, va) <= 16.6) return false
      } else if (filterVolatility === 'high_avg') {
        if (vh == null || va == null || ((vh + va) / 2.0) <= 18.0) return false
      }
    }

    return true
  })
}

export default function App() {
  const [sport, setSport] = useState('basketball')
  const [dates, setDates] = useState([])   // [{date,graded,...}]
  const [selectedDate, setSelectedDate] = useState(null)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [sortBy, setSortBy] = useState('competition')
  const [filterDecision, setFilterDecision] = useState('all')
  const [filterOutcome, setFilterOutcome] = useState('all')
  const [filterCorner, setFilterCorner] = useState('all')
  const [filterShots, setFilterShots] = useState('all') // 'all' | 'plays' | 'over' | 'under' | 'exp_high' | 'exp_low'
  const [filterCountry, setFilterCountry] = useState('all')
  const [filterDraw, setFilterDraw] = useState(0)    // min draw_prob_1x2 threshold
  const [filterBttsHitRate, setFilterBttsHitRate] = useState(0) // min BTTS hit rate percentage
  const [filterO25, setFilterO25] = useState(0)    // min Over 2.5 probability percentage
  const [filterHsh, setFilterHsh] = useState('all') // 'all' | 'plays' | '2h' | '1h'
  const [filterMape, setFilterMape] = useState(100)  // max error percentage
  const [filterLeagueTier, setFilterLeagueTier] = useState('all') // 'all' | 's' | 'sa' | 'sab' | 'no_fade'
  const [filterConfidence, setFilterConfidence] = useState('all') // 'all' | '[HIGH]' | '[MODERATE]+'
  const [filterBuffer, setFilterBuffer] = useState('all') // 'all' | '[STRONG]+' | '[ELITE BUFFER]' | '[STRONG BUFFER]' | '[NEUTRAL]' | '[AVOID]'
  const [filterMinGames, setFilterMinGames] = useState(0)     // 0 = all, 3 = min 3+ games
  const [filterWomen, setFilterWomen] = useState('all') // 'all' | 'women' | 'men'
  const [hidePlayoffs, setHidePlayoffs] = useState(false) // true = hide playoff games
  const [smartEdgeFilter, setSmartEdgeFilter] = useState(false) // 🎯 Smart Edge filter
  const [filterSignal, setFilterSignal] = useState('all') // 'all' | 'clash' | 'shootout'
  const [filterOverPreset, setFilterOverPreset] = useState('all') // 'all' | 'ovr_low_tov' | 'both_ovr_70' | 'low_tov'
  const [filterUnderPreset, setFilterUnderPreset] = useState('all') // 'all' | '60' | '70'
  const [filterMc, setFilterMc] = useState('all') // 'all' | 'ml_70' | 'ml_65' | 'htft_65' | 'halves_70'
  const [bIndexTeams, setBIndexTeams] = useState([])
  const [filterDragDown, setFilterDragDown] = useState(false) // ⚓ Drag-Down Under filter
  const [filterSDI, setFilterSDI] = useState('all') // ⭐ SDI tier filter: all | balanced | amber | red | volatile
  const [filterVolatility, setFilterVolatility] = useState('all') // 🎯 Team scoring volatility shading filter
  const [filterCreator, setFilterCreator] = useState('all') // 🎯 Creator/Playmaker Risk: all | low | low_either | moderate | high | high_both | no_data
  const [filterNormalEdge, setFilterNormalEdge] = useState('all') // 📏 Normal Edge filter: all | 3 | 4 | 5 | 7 | 10 | 15 | over_4 | under_4
  const [filterSegment, setFilterSegment] = useState('all') // 'all' | 'FIBA_CORE' | 'NBA_MEN' | 'NCAA_MEN' | 'NBA_GLEAGUE' | 'ASIA' | 'WOMEN'

  // High-level App View Mode 
  const [viewMode, setViewMode] = useState('matches') // 'matches' | 'teams' | 'live'

  // Default to Full View on desktop (>768px) and Compact Mode on small/mobile screens (<=768px)
  const [compactMode, setCompactMode] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  )
  const userToggledCompactRef = useRef(false)

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)')
    const onChange = (e) => {
      if (!userToggledCompactRef.current) {
        setCompactMode(e.matches)
      }
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const toggleCompact = () => {
    userToggledCompactRef.current = true
    setCompactMode(prev => !prev)
  }

  // ── Night Shift ──────────────────────────────────────────
  const [nightShift, setNightShift] = useState(() => {
    const manual = localStorage.getItem('nightShiftOverride')
    return manual !== null ? manual === 'true' : true
  })

  // Apply theme to body
  useEffect(() => {
    document.body.dataset.theme = nightShift ? 'dark' : 'light'
  }, [nightShift])

  const toggleNightShift = () => {
    setNightShift(prev => {
      const next = !prev
      localStorage.setItem('nightShiftOverride', String(next))
      return next
    })
  }

  const [leaderboard, setLeaderboard] = useState([])
  const [teamLeaderboard, setTeamLeaderboard] = useState([])
  const [showScrollTop, setShowScrollTop] = useState(false)

  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 400)
    }
    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  useEffect(() => {
    if (sport === 'darts') {
      setDates([])
      setData(null)
      setError(null)
      setLoading(false)
      return
    }
    let isActive = true
    setLoading(true)
    fetchDates(sport)
      .then(d => {
        if (!isActive) return
        setDates(d)
        if (d.length > 0) {
          const now = new Date()
          const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
          const utcToday = now.toISOString().slice(0, 10)

          // 1. Try to find Today's date entry in the dates list
          const matchesToday = d.find(x => {
            const base = x.date.replace('_v2', '')
            return base === localToday || base === utcToday
          })

          // 2. Check if user already explicitly selected a date
          const isSelectedToday = selectedDate && (
            selectedDate.replace('_v2', '') === localToday ||
            selectedDate.replace('_v2', '') === utcToday
          )
          const matchesSelected = selectedDate ? d.find(x => x.date === selectedDate) : null

          if (!selectedDate || isSelectedToday) {
            // Initial visit OR user was on "Today": always prefer Today for this sport
            if (matchesToday) {
              setSelectedDate(matchesToday.date)
            } else {
              // If today doesn't exist, pick the most recent date <= today (avoid future dates)
              const pastOrToday = d.filter(x => x.date.replace('_v2', '') <= localToday)
              setSelectedDate(pastOrToday.length > 0 ? pastOrToday[0].date : d[0].date)
            }
          } else if (matchesSelected) {
            // User had explicitly selected a past date and it exists in this sport: keep it
            setSelectedDate(matchesSelected.date)
          } else if (matchesToday) {
            // Selected date from other sport doesn't exist here: fallback to Today
            setSelectedDate(matchesToday.date)
          } else {
            const pastOrToday = d.filter(x => x.date.replace('_v2', '') <= localToday)
            setSelectedDate(pastOrToday.length > 0 ? pastOrToday[0].date : d[0].date)
          }
        } else {
          setSelectedDate(null)
          setData(null)
        }
        setLoading(false)
      })
      .catch(() => {
        if (!isActive) return
        setError(`Could not fetch ${sport} dates.`)
        setLoading(false)
      })

    fetchLeaderboard(sport)
      .then(d => { if (isActive) setLeaderboard(d) })
      .catch(e => console.warn(`Could not fetch ${sport} leaderboard:`, e))

    fetchTeamLeaderboard(sport)
      .then(d => { if (isActive) setTeamLeaderboard(d) })
      .catch(e => console.warn(`Could not fetch ${sport} team leaderboard:`, e))

    if (sport === 'basketball') {
      fetchFibaTrankRatings()
        .then(d => { if (isActive && d?.teams) setBIndexTeams(d.teams) })
        .catch(() => {})
    }

    return () => { isActive = false }
  }, [sport])

  useEffect(() => {
    if (!selectedDate || sport === 'darts') return
    let isActive = true
    setLoading(true); setError(null);
    fetchPredictions(selectedDate, sport)
      .then(d => {
        if (isActive) {
          setData(d); setLoading(false)
        }
      })
      .catch(e => {
        if (isActive) {
          setError(e.message); setLoading(false)
        }
      })
    return () => { isActive = false }
  }, [selectedDate, sport])

  const countries = useMemo(() => {
    if (!data || !data.predictions) return []
    const list = [...new Set(data.predictions.map(p => p.country).filter(Boolean))]
    list.sort((a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' }))
    return ['all', ...list]
  }, [data])

  const bIndexMap = useMemo(() => buildBIndexMap(bIndexTeams), [bIndexTeams])

  const filtered = useMemo(() => {
    if (!data) return []
    return filterPredictions(data.predictions, filterDecision, filterOutcome, filterCountry, filterDraw, sport, leaderboard, filterMape, filterBttsHitRate, filterWomen, hidePlayoffs, smartEdgeFilter, teamLeaderboard, filterCorner, filterO25, filterConfidence, filterSignal, filterDragDown, filterBuffer, filterShots, filterSDI, filterNormalEdge, filterHsh, filterMinGames, filterSegment, filterCreator, filterLeagueTier, filterVolatility, filterOverPreset, bIndexMap, filterUnderPreset, filterMc
    );
  }, [data, filterDecision, filterOutcome, filterCountry, filterDraw, sport, leaderboard, filterMape, filterBttsHitRate, filterWomen, hidePlayoffs, smartEdgeFilter, teamLeaderboard, filterCorner, filterO25, filterConfidence, filterSignal, filterDragDown, filterBuffer, filterShots, filterSDI, filterNormalEdge, filterHsh, filterMinGames, filterSegment, filterCreator, filterLeagueTier, filterVolatility, filterOverPreset, bIndexMap, filterUnderPreset, filterMc])

  const groups = useMemo(() => sortGroups(groupByLeague(filtered, sport), sortBy, sport, leaderboard), [filtered, sortBy, sport, leaderboard])

  const counts = useMemo(() => {
    if (sport === 'football') {
      const yes = filtered.filter(p => p.btts_decision === 'PLAY YES').length
      const no = filtered.filter(p => p.btts_decision === 'PLAY NO' || p.btts_decision === '[STRONG] PLAY NO').length
      const strong = filtered.filter(p => p.btts_decision === '[STRONG] PLAY NO').length
      const pass = filtered.filter(p => p.btts_decision === 'PASS').length
      return { total: filtered.length, yes, no, strong, pass }
    } else {
      const isHighOver = p => Boolean((p.market_total && p.model_total && p.market_total > 50 && (p.model_total - p.market_total) >= ((p.mbet_threshold || 6.5) + 1.5)) || (p.decision === 'PLAY OVER' && p.confidence === 'HIGH'))
      const isHighUnder = p => Boolean((p.market_total && p.model_total && p.market_total > 50 && (p.market_total - p.model_total) >= ((p.mbet_threshold || 6.5) + 1.5)) || (p.decision === 'PLAY UNDER' && p.confidence === 'HIGH'))
      const yes = filtered.filter(isHighOver).length
      const no = filtered.filter(isHighUnder).length
      const strong = filtered.filter(p => (p.edge ?? 0) > 5.0).length
      const pass = filtered.filter(p => !isHighOver(p) && !isHighUnder(p)).length
      // Count unique fixtures (not raw predictions which may include both models)
      const matchSet = new Set(filtered.map(p => `${p.home_team}||${p.away_team}||${p.time}`))
      return { total: matchSet.size, yes, no, strong, pass }
    }
  }, [filtered, sport])

  // Is this date graded at all (partially or fully)?
  const dateInfo = dates.find(d => d.date === selectedDate)
  const hasGrading = (dateInfo?.graded_count ?? 0) > 0

  return (
    <div className={`app ${compactMode ? 'compact-mode' : ''}`}>
      <Header
        dates={dates}
        selected={selectedDate}
        onSelect={setSelectedDate}
        sport={sport}
        setSport={(s) => {
          setSport(s);
          if (viewMode === 'props') setViewMode('matches');
          setData(null);
          setError(null);
          setFilterDecision('all');
          setFilterOutcome('all');
          setFilterCorner('all');
          setFilterShots('all');
          setFilterCountry('all');
          setFilterDraw(0);
          setFilterBttsHitRate(0);
          setFilterO25(0);
          setFilterHsh('all');
          setFilterMape(100);
          setFilterLeagueTier('all');
          setFilterConfidence('all');
          setFilterBuffer('all');
          setFilterMinGames(0);
          setFilterWomen('all');
          setHidePlayoffs(false);
          setSmartEdgeFilter(false);
          setFilterSignal('all');
          setFilterOverPreset('all');
          setFilterUnderPreset('all');
          setFilterMc('all');
          setFilterDragDown(false);
          setFilterNormalEdge('all');
          setFilterVolatility('all');
          setFilterSegment('all');
          setFilterCreator('all');
          setViewMode('matches');
        }}
        filterDecision={filterDecision}
        setFilterDecision={setFilterDecision}
        filterDraw={filterDraw}
        setFilterDraw={setFilterDraw}
        setFilterCountry={setFilterCountry}
        compactMode={compactMode}
        toggleCompact={toggleCompact}
        nightShift={nightShift}
        toggleNightShift={toggleNightShift}
      />
      <div className="main-wrapper">
        {sport === 'darts' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button
                className={`night-shift-btn ${nightShift ? 'active' : ''}`}
                onClick={toggleNightShift}
                title="Night Shift: click to toggle"
              >
                {nightShift ? '🌙' : '☀️'}
              </button>
            </div>
            <DartsDashboard />
          </>
        ) : (
        <>

        {/* Scorecard (only shown if grading data exists) */}
        {hasGrading && data && <Scorecard data={data} sport={sport} />}

        {/* API connection error — shown prominently above controls */}
        {error && !loading && (
          <div style={{ background: '#fff1f2', border: '1px solid #fecdd3', borderRadius: 8, padding: '12px 16px', marginBottom: 12, color: '#991b1b', fontWeight: 600, fontSize: 13 }}>
            ❌ {error}
          </div>
        )}

        {/* Controls row */}
        <div className="controls-bar">
          {sport === 'basketball' && (
            <div style={{ display: 'flex', background: '#f1f5f9', borderRadius: 8, padding: 3, gap: 2, marginRight: 16 }}>
              {[['all', 'All'], ['women', '♀ Women'], ['men', '♂ Men']].map(([val, label]) => (
                <button
                  key={val}
                  onClick={() => setFilterWomen(val)}
                  style={{
                    padding: '4px 12px',
                    fontSize: 13,
                    fontWeight: 700,
                    borderRadius: 6,
                    border: 'none',
                    cursor: 'pointer',
                    background: filterWomen === val ? '#fff' : 'transparent',
                    color: filterWomen === val
                      ? (val === 'women' ? '#db2777' : val === 'men' ? '#2563eb' : '#0f172a')
                      : '#64748b',
                    boxShadow: filterWomen === val ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    transition: 'all 0.15s'
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="control-group">
            <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 600 }}>Sort:</span>
            {['competition', 'country', 'time'].map(s => (
              <button key={s} className={`control-btn ${sortBy === s ? 'active' : ''}`} onClick={() => setSortBy(s)}>
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}

          </div>

          {sport === 'football' && (
            <div className="control-group">
              <select className="filter-select" value={filterOutcome} onChange={e => setFilterOutcome(e.target.value)}>
                <option value="all">All 1X2</option>
                <option value="[STRONG] PLAY">[STRONG] PLAY</option>
                <option value="PLAY">PLAY (Any)</option>
                <option value="LEAN">LEAN</option>
              </select>

              <select className="filter-select" value={filterDraw} onChange={e => setFilterDraw(Number(e.target.value))}>
                <option value={0}>Draw (All)</option>
                <option value={-1}>{'\uD83C\uDFAF'} Smart Draw Value</option>
                <option value={30}>{'Draw \u2265 30%'}</option>
                <option value={33}>{'Draw \u2265 33%'}</option>
                <option value={35}>{'Draw \u2265 35%'}</option>
                <option value={38}>{'Draw \u2265 38%'}</option>
              </select>

              <select className="filter-select" value={filterBttsHitRate} onChange={e => setFilterBttsHitRate(Number(e.target.value))}>
                <option value={0}>BTTS (All)</option>
                <option value={70}>BTTS ≥ 70%</option>
                <option value={60}>BTTS ≥ 60%</option>
                <option value={50}>BTTS ≥ 50%</option>
              </select>

              <select className="filter-select" value={filterO25} onChange={e => setFilterO25(Number(e.target.value))}>
                <option value={0}>O2.5 (All)</option>
                <option value={80}>O2.5 ≥ 80%</option>
                <option value={75}>O2.5 ≥ 75%</option>
                <option value={70}>O2.5 ≥ 70%</option>
                <option value={65}>O2.5 ≥ 65%</option>
                <option value={60}>O2.5 ≥ 60%</option>
                <option value={50}>O2.5 ≥ 50%</option>
              </select>

              <select className="filter-select" value={filterCorner} onChange={e => setFilterCorner(e.target.value)}>
                <option value="all">All corners</option>
                <option value="plays">All Plays (YES / NO)</option>
                <option value="over">OVER 10.5 (YES)</option>
                <option value="under">UNDER 10.5 (NO)</option>
                <option value="exp_high">Exp ≥ 10.5</option>
                <option value="exp_low">Exp &lt; 9.5</option>
              </select>

              <select className="filter-select" value={filterShots} onChange={e => setFilterShots(e.target.value)}>
                <option value="all">All shots</option>
                <option value="elite">⚡ [ELITE SHOTS] (80+)</option>
                <option value="strong">🔥 [STRONG SHOTS]+ (65+)</option>
                <option value="solid">🛡️ [SOLID SHOTS]+ (50+)</option>
                <option value="sot_elite">🎯 [ELITE SOT] Only</option>
                <option value="sot_all">🎯 Any SoT Play</option>
                <option value="plays">⚽ Any Shots/SoT</option>
              </select>

              <select className="filter-select" value={filterHsh} onChange={e => setFilterHsh(e.target.value)}>
                <option value="all">HSH (All)</option>
                <option value="plays">⏱️ HSH Plays (1H / 2H)</option>
                <option value="2h">⏱️ HSH: 2nd Half (2H)</option>
                <option value="1h">⏱️ HSH: 1st Half (1H)</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '135px' }}
                value={filterMinGames}
                onChange={e => setFilterMinGames(Number(e.target.value))}
                title="Minimum games played by both teams"
              >
                <option value={0}>Min Games: All</option>
                <option value={3}>Min Games: 3+</option>
                <option value={5}>Min Games: 5+</option>
                <option value={8}>Min Games: 8+</option>
                <option value={10}>Min Games: 10+</option>
              </select>
            </div>
          )}

          {sport === 'basketball' && (
            <div className="control-group">
              <select className="filter-select" style={{ width: '165px' }} value={filterLeagueTier} onChange={e => setFilterLeagueTier(e.target.value)} title="Filter leagues by live O/U edge tier">
                <option value="all">Edge Tier: All</option>
                <option value="s">⭐ Tier S Only</option>
                <option value="sa">🟢 Tier S + A (Proven)</option>
                <option value="sab">🟡 Tier S / A / B</option>
                <option value="no_fade">🚫 Hide Fade (Tier F)</option>
              </select>

              <select className="filter-select" style={{ width: '130px' }} value={filterMape} onChange={e => setFilterMape(Number(e.target.value))}>
                <option value={100}>League MAPE</option>
                <option value={10.0}>&lt; 10.0% MAPE</option>
                <option value={8.0}>&lt; 8.0% MAPE</option>
                <option value={6.5}>&lt; 6.5% MAPE</option>
                <option value={5.0}>&lt; 5.0% MAPE</option>
              </select>

              <select className="filter-select" style={{ width: '150px' }} value={filterConfidence} onChange={e => setFilterConfidence(e.target.value)}>
                <option value="all">Confidence: All</option>
                <option value="[ELITE]">⭐ Elite (90+)</option>
                <option value="[HIGH]">🟢 High (75–89)</option>
                <option value="[SOLID]">🟡 Solid (60–74)</option>
                <option value="[MODERATE]">🟠 Moderate (45–59)</option>
                <option value="[LOW]">🔵 Low (30–44)</option>
                <option value="[AVOID]">🔴 Avoid (&lt; 30)</option>
                <option value="[SOLID]+">⚡ Solid+ (60+)</option>
                <option value="[MODERATE]+">⚡ Moderate+ (45+)</option>
              </select>

              <select className="filter-select" style={{ width: '160px' }} value={filterBuffer} onChange={e => setFilterBuffer(e.target.value)}>
                <option value="all">Buffer Floor: All</option>
                <option value="[ELITE BUFFER]">🏆 Elite Buffer (40+ pts)</option>
                <option value="[STRONG]+">🛡️ Strong+ (28+ pts)</option>
                <option value="[STRONG BUFFER]">🟢 Strong Buffer (28–39)</option>
                <option value="[NEUTRAL]">🟡 Neutral (16–27)</option>
                <option value="[MARGINAL]">🟠 Marginal (1–15)</option>
                <option value="[AVOID]">⛔ Avoid (0 pts)</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '135px' }}
                value={filterMinGames}
                onChange={e => setFilterMinGames(Number(e.target.value))}
                title="Minimum games played / graded by both teams"
              >
                <option value={0}>Min Games: All</option>
                <option value={3}>Min Games: 3+</option>
                <option value={5}>Min Games: 5+</option>
                <option value={8}>Min Games: 8+</option>
                <option value={10}>Min Games: 10+</option>
              </select>

              <select className="filter-select" style={{ width: '185px' }} value={filterDecision} onChange={e => setFilterDecision(e.target.value)}>
                <option value="all">MBET Edge: All</option>
                <option value="all_mbet">🎯 All MBET Plays (Solid + High)</option>
                <option value="plays">🔥 MBET High Plays (Edge ≥ MBET+1.5)</option>
                <option value="solid">💎 MBET Solid Plays (MBET ≤ Edge)</option>
                <option value="ALL_UNDER">🔴 ALL UNDER (Solid + High)</option>
                <option value="ALL_OVER">🟢 ALL OVER (Solid + High)</option>
                <option value="PLAY UNDER">🔴 PLAY UNDER (High Only)</option>
                <option value="PLAY OVER">🟢 PLAY OVER (High Only)</option>
                <option value="SOLID_UNDER">🔴 SOLID UNDER Only</option>
                <option value="SOLID_OVER">🟢 SOLID OVER Only</option>
                <option value="PASS">⚪ PASS / Below MBET</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '185px' }}
                value={filterNormalEdge}
                onChange={e => setFilterNormalEdge(e.target.value)}
                title="Normal (Raw) Edge: |Model Total - Market Line|"
              >
                <option value="all">Normal Edge: All</option>
                <option value="positive">📈 All Positive (&gt; 0)</option>
                <option value="negative">📉 All Negative (&lt; 0)</option>
                <option value="5">🔥 Edge ≥ 5.0 pts</option>
                <option value="10">🚀 Edge ≥ 10.0 pts</option>
                <option value="15">🏆 Edge ≥ 15.0 pts</option>
                <option value="close_6">📏 Edge ≤ 6.0 pts</option>
                <option value="close_3">⚖️ Close to Market (≤ 3.0 pts)</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '175px' }}
                value={filterSDI}
                onChange={e => setFilterSDI(e.target.value)}
                title="Star Dependency Index — filter by scoring concentration risk tier"
              >
                <option value="all">⭐ SDI Risk: All</option>
                <option value="green">🟢 Has GREEN (≥1 GREEN)</option>
                <option value="balanced">🟢 Balanced (Both GREEN)</option>
                <option value="amber">🟡 Moderate (Has AMBER)</option>
                <option value="red">🔴 High Dep (Has RED)</option>
                <option value="volatile">⚠️ Any Volatile (≥1 RED)</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '175px' }}
                value={filterCreator}
                onChange={e => setFilterCreator(e.target.value)}
                title="Creator Dependency — filter by playmaker concentration risk tier"
              >
                <option value="all">🎯 Creator Risk: All</option>
                <option value="low_either">🟢 Any Low Creator</option>
                <option value="low">🟢 Both Low (Balanced)</option>
                <option value="moderate">🟡 Any Moderate Creator</option>
                <option value="high">🔴 Any High Creator</option>
                <option value="high_both">🔴 Both High Creator</option>
                <option value="no_data">⬜ No Creator Data</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '175px' }}
                value={filterVolatility}
                onChange={e => setFilterVolatility(e.target.value)}
                title="Team Scoring Volatility Shading: Green (< 14.8), Blue (14.8–16.6), Unshaded (> 16.6)"
              >
                <option value="all">Volatility: All</option>
                <option value="both_green">🟢 Both Green (&lt; 14.8)</option>
                <option value="both_stable">🔵 Both Green/Blue (≤ 16.6)</option>
                <option value="any_green">🟢 1+ Green (&lt; 14.8)</option>
                <option value="any_stable">🔵 1+ Green/Blue (≤ 16.6)</option>
                <option value="mixed">⚖️ 1 Stable + 1 Volatile</option>
                <option value="both_volatile">⚪ Both Volatile (&gt; 16.6)</option>
                <option value="high_avg">🔥 High Avg Vol (&gt; 18.0)</option>
              </select>

              <select
                className="filter-select"
                style={{ width: '160px' }}
                value={filterSegment}
                onChange={e => setFilterSegment(e.target.value)}
                title="League Segment: Filter by validated basketball archetype"
              >
                <option value="all">Segment: All</option>
                <option value="FIBA_CORE">🌐 FIBA Core (40m)</option>
                <option value="NBA_MEN">🏀 NBA Men (48m)</option>
                <option value="NCAA_MEN">🎓 NCAA Men (College)</option>
                <option value="NBA_GLEAGUE">⚡ NBA G-League</option>
                <option value="ASIA">🌏 Asian Leagues</option>
                <option value="WOMEN">♀ Women's Basketball</option>
              </select>

              <button
                onClick={() => setHidePlayoffs(!hidePlayoffs)}
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 700,
                  borderRadius: 6,
                  border: `1px solid ${hidePlayoffs ? '#fecaca' : '#e2e8f0'}`,
                  cursor: 'pointer',
                  background: hidePlayoffs ? '#fef2f2' : '#f8fafc',
                  color: hidePlayoffs ? '#ef4444' : '#64748b',
                  transition: 'all 0.15s'
                }}
                title={hidePlayoffs ? "Playoff games are hidden" : "Showing playoff games"}
              >
                {hidePlayoffs ? '❌ Playoffs Hidden' : '🏆 Playoffs Included'}
              </button>




              <button
                onClick={() => setFilterSignal(s => s === 'all' ? 'clash' : s === 'clash' ? 'shootout' : 'all')}
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  borderRadius: 6,
                  border: `1px solid ${filterSignal === 'clash' ? '#f59e0b' : filterSignal === 'shootout' ? '#ef4444' : '#e2e8f0'}`,
                  cursor: 'pointer',
                  background: filterSignal === 'clash' ? '#fef3c7' : filterSignal === 'shootout' ? '#fee2e2' : '#f8fafc',
                  color: filterSignal === 'clash' ? '#b45309' : filterSignal === 'shootout' ? '#b91c1c' : '#64748b',
                  transition: 'all 0.15s'
                }}
                title="Cycle: All -> ⚡ Clash Signals (Under) -> 🔥 Shootout Signals (Over) -> Off"
              >
                {filterSignal === 'clash' ? '⚡ Clash Under: ON' : filterSignal === 'shootout' ? '🔥 Shootout Over: ON' : '⚡🔥 Signals'}
              </button>

              <button
                onClick={() => setFilterOverPreset(s => s === 'all' ? 'ovr_low_tov' : s === 'ovr_low_tov' ? 'ovr70_low_tov' : s === 'ovr70_low_tov' ? 'both_ovr_70' : s === 'both_ovr_70' ? 'low_tov' : s === 'low_tov' ? 'wf_ovr' : 'all')}
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  borderRadius: 6,
                  border: `1px solid ${filterOverPreset === 'ovr_low_tov' ? '#10b981' : filterOverPreset === 'ovr70_low_tov' ? '#0ea5e9' : filterOverPreset === 'both_ovr_70' ? '#22c55e' : filterOverPreset === 'low_tov' ? '#f59e0b' : filterOverPreset === 'wf_ovr' ? '#06b6d4' : '#e2e8f0'}`,
                  cursor: 'pointer',
                  background: filterOverPreset === 'ovr_low_tov' ? '#d1fae5' : filterOverPreset === 'ovr70_low_tov' ? '#e0f2fe' : filterOverPreset === 'both_ovr_70' ? '#dcfce7' : filterOverPreset === 'low_tov' ? '#fef3c7' : filterOverPreset === 'wf_ovr' ? '#cffafe' : '#f8fafc',
                  color: filterOverPreset === 'ovr_low_tov' ? '#065f46' : filterOverPreset === 'ovr70_low_tov' ? '#0369a1' : filterOverPreset === 'both_ovr_70' ? '#15803d' : filterOverPreset === 'low_tov' ? '#92400e' : filterOverPreset === 'wf_ovr' ? '#0e7490' : '#64748b',
                  transition: 'all 0.15s'
                }}
                title="Cycle Over Filters: 💎 OVR60+Driver -> 🔥 OVR70+Driver -> 🚀 Both OVR>=70 -> ⚡ Driver Only -> 🧪 WF Avg OVR>=70 (Pure B-INDEX A/B) -> Off"
              >
                {filterOverPreset === 'ovr_low_tov'
                  ? '💎 OVR60 + Driver: ON'
                  : filterOverPreset === 'ovr70_low_tov'
                    ? '🔥 OVR70 + Driver: ON'
                    : filterOverPreset === 'both_ovr_70'
                      ? '🚀 Both OVR >= 70: ON'
                      : filterOverPreset === 'low_tov'
                        ? '⚡ Driver Only: ON'
                        : filterOverPreset === 'wf_ovr'
                          ? '🧪 WF OVR ≥ 70: ON'
                          : '📈 Over Filters'}
              </button>

              <button
                onClick={() => setFilterUnderPreset(s => s === 'all' ? '60' : s === '60' ? '70' : s === '70' ? 'wf_und' : 'all')}
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  borderRadius: 6,
                  border: `1px solid ${filterUnderPreset === '60' ? '#3b82f6' : filterUnderPreset === '70' ? '#8b5cf6' : filterUnderPreset === 'wf_und' ? '#06b6d4' : '#e2e8f0'}`,
                  cursor: 'pointer',
                  background: filterUnderPreset === '60' ? '#dbeafe' : filterUnderPreset === '70' ? '#ede9fe' : filterUnderPreset === 'wf_und' ? '#cffafe' : '#f8fafc',
                  color: filterUnderPreset === '60' ? '#1e40af' : filterUnderPreset === '70' ? '#5b21b6' : filterUnderPreset === 'wf_und' ? '#0e7490' : '#64748b',
                  transition: 'all 0.15s'
                }}
                title="Cycle Under Filters: 📉 Both UND >= 60 -> 🔒 Both UND >= 70 -> 🧪 WF Avg UND >= 70 (Pure B-INDEX A/B) -> Off"
              >
                {filterUnderPreset === '60' ? '📉 Both UND >= 60: ON' : filterUnderPreset === '70' ? '🔒 Both UND >= 70: ON' : filterUnderPreset === 'wf_und' ? '🧪 WF UND ≥ 70: ON' : '📉 Both UND'}
              </button>

              <button
                onClick={() => setFilterMc(s => s === 'all' ? 'ml_70' : s === 'ml_70' ? 'ml_65' : s === 'ml_65' ? 'htft_65' : s === 'htft_65' ? 'halves_70' : 'all')}
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  borderRadius: 6,
                  border: `1px solid ${filterMc === 'ml_70' ? '#10b981' : filterMc === 'ml_65' ? '#0ea5e9' : filterMc === 'htft_65' ? '#8b5cf6' : filterMc === 'halves_70' ? '#f59e0b' : '#e2e8f0'}`,
                  cursor: 'pointer',
                  background: filterMc === 'ml_70' ? '#d1fae5' : filterMc === 'ml_65' ? '#e0f2fe' : filterMc === 'htft_65' ? '#ede9fe' : filterMc === 'halves_70' ? '#fef3c7' : '#f8fafc',
                  color: filterMc === 'ml_70' ? '#065f46' : filterMc === 'ml_65' ? '#0369a1' : filterMc === 'htft_65' ? '#5b21b6' : filterMc === 'halves_70' ? '#92400e' : '#64748b',
                  transition: 'all 0.15s'
                }}
                title="Cycle Student-t MC Filters: 🎲 ML >= 70% -> 🎲 ML >= 65% -> 🔒 HT/FT >= 65% -> ⚖️ Both Halves >= 70% -> Off"
              >
                {filterMc === 'ml_70'
                  ? '🎲 MC ML ≥ 70%: ON'
                  : filterMc === 'ml_65'
                    ? '🎲 MC ML ≥ 65%: ON'
                    : filterMc === 'htft_65'
                      ? '🔒 MC HT/FT ≥ 65%: ON'
                      : filterMc === 'halves_70'
                        ? '⚖️ MC 2/2 Halves ≥ 70%: ON'
                        : '🎲 MC Sim'}
              </button>

            </div>
          )}

          <div className="control-group">
            <select className="filter-select" value={filterCountry} onChange={e => setFilterCountry(e.target.value)}>
              {countries.map(c => <option key={c} value={c}>{c === 'all' ? 'All countries' : c}</option>)}
            </select>
          </div>

          <div className="controls-bar-right">
            {data && (
              <div className="summary-pill">
                <strong>{counts.total}</strong> games
                {sport === 'football' && (
                  <>
                    {' · '}
                    <span style={{ color: '#16a34a', fontWeight: 600 }}>{counts.yes} YES</span> ·{' '}
                    <span style={{ color: '#dc2626', fontWeight: 600 }}>{counts.no} NO</span>
                    {counts.strong > 0 && <span style={{ color: '#7f1d1d', fontWeight: 700 }}> ({counts.strong} ⚡)</span>} ·{' '}
                    <span style={{ color: '#6b7280' }}>{counts.pass} PASS</span>
                  </>
                )}
              </div>
            )}



            {/* Props, T-Rank, Live & Night Shift Toggles */}
            {sport === 'basketball' && (
              <>
                <button
                  className={`control-btn ${viewMode === 'trank' ? 'active' : ''}`}
                  onClick={() => setViewMode(viewMode === 'trank' ? 'matches' : 'trank')}
                  style={{
                    background: viewMode === 'trank' ? '#0284c7' : '',
                    color: viewMode === 'trank' ? '#fff' : '',
                    fontWeight: 700,
                    border: viewMode === 'trank' ? '1px solid #38bdf8' : ''
                  }}
                  title="Blowrout Index: Team Efficiency, Four Factors & O/U Ratings"
                >
                  📊 B-INDEX
                </button>
                <button
                  className={`control-btn ${viewMode === 'props' ? 'active' : ''}`}
                  onClick={() => setViewMode(viewMode === 'props' ? 'matches' : 'props')}
                  style={{
                    background: viewMode === 'props' ? '#7c3aed' : '',
                    color: viewMode === 'props' ? '#fff' : '',
                    fontWeight: 700,
                    border: viewMode === 'props' ? '1px solid #a855f7' : ''
                  }}
                  title="NBA Player Props Quantitative Engine"
                >
                  🎯 PLAYER PROPS
                </button>
              </>
            )}
            <button
              className={`control-btn ${viewMode === 'live' ? 'active' : ''}`}
              onClick={() => setViewMode(viewMode === 'live' ? 'matches' : 'live')}
              style={{ background: viewMode === 'live' ? (sport === 'basketball' ? '#f97316' : '#ef4444') : '', color: viewMode === 'live' ? '#fff' : '', fontWeight: 700 }}
              title="Live In-Play Radar"
            >
              {sport === 'basketball' ? '🏀 LIVE' : '🔴 LIVE'}
            </button>
            <button
              className={`night-shift-btn ${nightShift ? 'active' : ''}`}
              onClick={toggleNightShift}
              title="Night Shift: click to toggle"
            >
              {nightShift ? '🌙' : '☀️'}
            </button>
          </div>

        </div>

        {loading && <div className="loading">⚽ Loading predictions…</div>}
        {error && <div className="empty-state"><div className="icon">❌</div><p>{error}</p></div>}
        {!loading && !error && viewMode === 'matches' && groups.length === 0 && data && (
          <div className="empty-state"><div className="icon">📭</div><p>No predictions match your filters.</p></div>
        )}

        {!loading && !error && viewMode === 'teams' && (
          <TeamTracker teamLeaderboard={teamLeaderboard} />
        )}

        {viewMode === 'live' && (
          <LiveDashboard sport={sport} />
        )}

        {viewMode === 'props' && (
          <PlayerPropsDashboard selectedDate={selectedDate} />
        )}

        {viewMode === 'trank' && sport === 'basketball' && (
          <FibaTrankDashboard
            todayPredictions={data?.predictions || []}
            selectedDate={selectedDate}
            availableDates={dates}
          />
        )}

        {!loading && !error && viewMode === 'matches' && groups.length > 0 && (
          <div className="predictions-table">
            {groups.map(g => {
              const stats = leaderboard.find(x => (g.league_id && x.league_id === g.league_id) || x.name === `${g.country?.toUpperCase()} — ${g.league?.toUpperCase()}`)
              return <LeagueGroup key={`${g.league_id}-${g.league}`} group={{ ...g, stats }} sport={sport} teamLeaderboard={teamLeaderboard} standingsByLeague={data?.standings_by_league || {}} bIndexMap={bIndexMap} filterMc={filterMc} />
            })}
          </div>
        )}
        </>
        )}


        {/* Scroll to Top Button */}
        <button
          className={`scroll-top-btn ${showScrollTop ? 'visible' : ''}`}
          onClick={scrollToTop}
          title="Go to top"
        >
          <svg fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 10l7-7m0 0l7 7m-7-7v18" />
          </svg>
        </button>
      </div>
    </div>
  )
}
