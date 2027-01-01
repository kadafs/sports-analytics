import { useState, useEffect } from 'react'
import { computeBufferHitRateRating, getSmartEdgeInfo } from '../App'
import { fetchBasketballSignalStats } from '../api'
import { evalMcBand, evalHandicapEv, evalMcTotalEdge, evalFibaEdge } from '../utils'

// Module-level shared cache so only one network call happens across all rendered rows
let _cachedSignalStats = null
let _signalStatsPromise = null

function loadSharedSignalStats(callback) {
  if (_cachedSignalStats) {
    callback(_cachedSignalStats)
    return
  }
  if (!_signalStatsPromise) {
    _signalStatsPromise = fetchBasketballSignalStats()
      .then(data => {
        _cachedSignalStats = data || {}
        return _cachedSignalStats
      })
      .catch(() => {
        _cachedSignalStats = {}
        return _cachedSignalStats
      })
  }
  _signalStatsPromise.then(stats => callback(stats))
}

function fmt(v, digits = 0) {
  if (v == null || v === '-') return '—'
  return typeof v === 'number' ? v.toFixed(digits) : v
}

function normalizeTeam(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function standingScore(rowName, targetName) {
  const n1 = normalizeTeam(rowName)
  const n2 = normalizeTeam(targetName)
  if (!n1 || !n2) return 0
  if (n1 === n2) return 1000
  if ((n1.includes(n2) || n2.includes(n1)) && Math.min(n1.length, n2.length) >= 4) {
    return 500 + Math.min(n1.length, n2.length)
  }
  const stopWords = new Set(['the', 'club', 'team', 'basket', 'basketball', 'bc', 'kc', 'kk', 'sk', 'fc'])
  const w1 = n1.split(' ').filter(w => w.length >= 2 && !stopWords.has(w))
  const w2 = n2.split(' ').filter(w => w.length >= 2 && !stopWords.has(w))
  if (!w1.length || !w2.length) return 0
  const s1 = new Set(w1)
  const s2 = new Set(w2)
  let shared = 0
  for (const w of s1) {
    if (s2.has(w)) shared++
  }
  if (shared === 0) return 0
  const union = new Set([...s1, ...s2]).size
  const jaccard = shared / union
  return jaccard >= 0.45 ? Math.round(jaccard * 300) : 0
}

function resolveStandingsTargets(groups, homeTeam, awayTeam) {
  let bestHome = null, bestHomeScore = 0
  let bestAway = null, bestAwayScore = 0
  for (const group of groups || []) {
    for (const st of group) {
      const name = st?.team?.name
      if (!name) continue
      const hs = standingScore(name, homeTeam)
      if (hs > bestHomeScore) {
        bestHomeScore = hs
        bestHome = st
      }
      const as = standingScore(name, awayTeam)
      if (as > bestAwayScore) {
        bestAwayScore = as
        bestAway = st
      }
    }
  }
  return { bestHome, bestAway }
}

const FINISHED_STATUSES = new Set([
  'FT', 'FINISHED', 'GAME FINISHED', 'AFTER OVERTIME',
  'AFTER PENALTIES', 'AOT', 'AP'
])
function isFinishedStatus(s) {
  return s && FINISHED_STATUSES.has(s.trim().toUpperCase())
}

// All known API-basketball statuses → 2-char abbreviations
function formatStatus(s) {
  if (!s) return s
  const upper = s.trim().toUpperCase()
  // Pre-game
  if (upper === 'NOT STARTED' || upper === 'SCHEDULED') return 'NS'
  // Abandoned / special
  if (upper.includes('POSTPONED')) return 'PP'
  if (upper.includes('CANCEL')) return 'CN'
  if (upper.includes('SUSPEND')) return 'SU'
  if (upper.includes('ABANDON')) return 'AB'
  if (upper.includes('INTERRUPT')) return 'IN'
  if (upper.includes('TECHNICAL')) return 'TL'
  if (upper.includes('WALKOVER') || upper.includes('WALK OVER')) return 'WO'
  if (upper.includes('FORFEIT')) return 'FF'
  if (upper.includes('AWARDED')) return 'AW'
  // In-progress
  if (upper === 'IN PLAY' || upper === 'IN PROGRESS' || upper === 'LIVE') return 'LIVE'
  if (upper === 'HALFTIME' || upper === 'HALF TIME' || upper === 'HT') return 'HT'
  if (upper.startsWith('QUARTER 1') || upper === 'Q1') return 'Q1'
  if (upper.startsWith('QUARTER 2') || upper === 'Q2') return 'Q2'
  if (upper.startsWith('QUARTER 3') || upper === 'Q3') return 'Q3'
  if (upper.startsWith('QUARTER 4') || upper === 'Q4') return 'Q4'
  if (upper.startsWith('OVERTIME') || upper === 'OT') return 'OT'
  if (upper === 'BREAK TIME') return 'BT'
  // Finished
  if (upper === 'FINISHED' || upper === 'GAME FINISHED' || upper === 'FT') return 'FT'
  if (upper === 'AFTER OVERTIME' || upper === 'AOT') return 'AO'
  if (upper === 'AFTER PENALTIES' || upper === 'AP') return 'AP'
  // Fallback: truncate to 2 chars
  return s.trim().substring(0, 2).toUpperCase()
}

export default function BasketballRow({ game: consolidatedGame, leagueHasAdv = false, teamLeaderboard = {}, leagueStandings = [], bIndexMap = null, filterMc = 'all', filterHcpEv = false, filterMcEdge = 'all', filterFibaEdge = 'all', compactMode = false }) {
  const [open, setOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('stats')

  // ── Pull top-level match info synced from App.jsx ──
  const {
    home_team,
    away_team,
    time = '',
    status: topStatus,
    actual_home_score: topHomeScore,
    actual_away_score: topAwayScore,
    actual_result: topResult,
    period_scores: topPeriodScores,
    boxscore: topBoxscore,
    predictions = {}
  } = consolidatedGame

  // ── Primary model resolution & Dual Model support ──
  const primary = predictions.adv || predictions.srs || {}
  const secondary = (predictions.adv && predictions.srs && predictions.adv !== predictions.srs)
    ? (predictions.adv === primary ? predictions.srs : predictions.adv)
    : null

  const {
    predicted_result = '',
    probs_1x2 = {},
    xpts_h = 0,
    xpts_a = 0,
    model_total = 0,
    market_total,
    edge,
    decision = 'MODEL ONLY',
    model_architecture = '[  SRS   ]',
    match_center = {},
    actual_home_score: primaryHomeScore,
    actual_away_score: primaryAwayScore,
    actual_result: primaryResult,
    period_scores: primaryPeriodScores,
    boxscore: primaryBoxscore,
    accuracy_tier,
    total_delta,
    home_team_volatility,
    away_team_volatility,
    selected_model: recordSelectedModel,
    adv_total: recordAdvTotal,
    srs_total: recordSrsTotal,
    adv_edge: recordAdvEdge,
    srs_edge: recordSrsEdge,
    model_agreement = null,
    model_divergence = null,
    mc_sim = null,
  } = primary

  // Use top-level synced values first, fallback to primary model values
  const finalStatus = topStatus || primary.status
  const finalHomeScore = topHomeScore !== undefined ? topHomeScore : primaryHomeScore
  const finalAwayScore = topAwayScore !== undefined ? topAwayScore : primaryAwayScore
  const finalResult = topResult || primaryResult
  const periodScores = topPeriodScores || primaryPeriodScores
  const boxscore = topBoxscore || primaryBoxscore
  const seasonBoxscore = match_center.season_boxscore || primary.season_boxscore || consolidatedGame?.season_boxscore || null
  const periodColumns = periodScores?.periods?.length
    ? [
        ...periodScores.periods,
        ...(periodScores.overtime ? [{ label: 'OT', home: periodScores.overtime.home, away: periodScores.overtime.away }] : [])
      ]
    : []

  const isAdvanced = model_architecture?.includes('ADVANCED')

  // Resolve dual model totals:
  // If record has explicit adv_total / srs_total (from v2 consensus engine), use them.
  // Otherwise, fall back to legacy consolidated predictions.adv / predictions.srs objects.
  const advTotal = recordAdvTotal ?? (isAdvanced ? model_total : (secondary?.model_total ?? null))
  const srsTotal = recordSrsTotal ?? (!isAdvanced ? model_total : (secondary?.model_total ?? null))
  const hasBothModels = advTotal != null && srsTotal != null

  const selectedModel = recordSelectedModel || (isAdvanced ? 'ADV' : 'SRS')
  const secondaryLabel = selectedModel === 'ADV' ? 'SRS' : 'ADV'
  const secondaryValue = selectedModel === 'ADV' ? srsTotal : advTotal
  const hasSRSFlag = hasBothModels || (!!secondary && isAdvanced)

  // Clash Indicator logic (207-game audit: 65.2% historical Under rate)
  const isClash = Boolean(primary.is_clash || secondary?.is_clash)
  const clashTrigger = primary.clash_trigger || secondary?.clash_trigger || 'CLASH'
  const isSharpOver = clashTrigger === 'SHARP OVER'

  // Drag-Down Under Indicator logic (77.7% Under rate vs market, -9.4 pts miss)
  const maeH = primary.mae_h ?? (consolidatedGame?.mae_h ?? null)
  const maeA = primary.mae_a ?? (consolidatedGame?.mae_a ?? null)
  const confBand = (primary.confidence_score_band || primary.band || '')
  const floorStatus = primary.floor_status || ''
  const isDragDown = Boolean(
    primary.is_drag_down || (
      confBand.includes('[AVOID]') &&
      floorStatus.startsWith('WEAK') &&
      maeH != null && maeA != null &&
      Math.min(maeH, maeA) <= 11.5 &&
      Math.max(maeH, maeA) >= 14.5
    )
  )

  const isShootout = Boolean(primary.is_shootout || secondary?.is_shootout)
  const shootoutTrigger = primary.shootout_trigger || secondary?.shootout_trigger || 'SHOOTOUT'
  const isSharpShootout = shootoutTrigger === 'SHARP SHOOTOUT'

  // Conference Tier Mismatch indicator — strictly NCAA leagues and Tier Gap >= 2
  const leagueName = (primary.league || consolidatedGame?.league || '').toUpperCase()
  const rawLeague = primary.league || consolidatedGame?.league || ''
  const rawCountry = primary.country || consolidatedGame?.country || ''
  const leagueKey = rawCountry && rawCountry !== 'Other' ? `${rawCountry} — ${rawLeague}` : rawLeague
  const leagueId = Number(primary.league_id ?? consolidatedGame?.league_id ?? 0)
  const isNcaa = leagueName.includes('NCAA') || leagueId === 116 || leagueId === 423 || (leagueId >= 11600 && leagueId <= 11699) || (leagueId >= 42300 && leagueId <= 42399)
  const tierGap = primary.tier_gap ?? primary.conference_tier_gap ?? consolidatedGame?.tier_gap ?? consolidatedGame?.conference_tier_gap
  const isMismatch = Boolean(isNcaa && (primary.is_mismatch ?? consolidatedGame?.is_mismatch) && (tierGap == null || tierGap >= 2))

  // High-Altitude Venue indicator (≥ 4,000 ft)
  const ALTITUDE_MAP = {
    'wyoming': 7220, 'air force': 6621, 'southern utah': 5800, 'colorado': 5360,
    'denver': 5280, 'new mexico': 5100, 'colorado state': 5004, 'montana state': 4800,
    'utah state': 4778, 'northern colorado': 4650, 'utah': 4657, 'byu': 4551,
    'brigham young': 4551, 'nevada': 4505, 'utah valley': 4500, 'idaho state': 4500,
    'weber state': 4300
  }
  const homeLower = (home_team || '').toLowerCase()
  const matchedAltKey = isNcaa ? Object.keys(ALTITUDE_MAP).find(k => homeLower.includes(k)) : null
  const isAltitudeVenue = Boolean(primary.is_altitude_venue || consolidatedGame?.is_altitude_venue || matchedAltKey)
  const altitudeFt = primary.altitude_ft || consolidatedGame?.altitude_ft || (matchedAltKey ? ALTITUDE_MAP[matchedAltKey] : null)
  const rawAltTag = primary.altitude_tag || consolidatedGame?.altitude_tag
  const altitudeTag = rawAltTag || (isAltitudeVenue ? (market_total && market_total <= 145.5 ? 'ALTITUDE - OVER ONLY' : 'AVOID - ALTITUDE') : null)
  const isAltitudeAvoid = altitudeTag === 'AVOID - ALTITUDE'

  const [signalStats, setSignalStats] = useState(_cachedSignalStats)

  useEffect(() => {
    if (!signalStats) {
      loadSharedSignalStats(stats => setSignalStats(stats))
    }
  }, [signalStats])

  const leagueWarnings = signalStats?.league_warnings || {}
  const leagueWarning = leagueWarnings[leagueKey] || leagueWarnings[rawLeague]

  const clashData = signalStats?.clash
  const shootoutData = signalStats?.shootout

  const clashSample = clashData?.sample || 324
  const clashUnderPct = isSharpOver
    ? (clashData?.sharp_over?.under_model_pct ?? 70.8)
    : (clashData?.under_model_pct ?? 61.1)
  const clashDelta = isSharpOver
    ? (clashData?.sharp_over?.avg_score_delta ?? -7.6)
    : (clashData?.avg_score_delta ?? -3.7)

  const shootoutSample = shootoutData?.sample || 77
  const shootoutMktPct = isSharpShootout
    ? (shootoutData?.sharp_shootout?.market_over_pct ?? 72.1)
    : (shootoutData?.market_over_pct ?? 72.6)
  const shootoutMktDelta = isSharpShootout
    ? (shootoutData?.sharp_shootout?.avg_market_delta ?? 6.9)
    : (shootoutData?.avg_market_delta ?? 8.0)

  const dragDownData = signalStats?.drag_down
  const dragDownSample = dragDownData?.mkt_sample || dragDownData?.sample || 99
  const dragDownMktPct = dragDownData?.under_mkt_pct ?? 72.7
  const dragDownMktDelta = dragDownData?.avg_market_delta ?? -8.2

  // Smart Edge Profile (Live Aggregated from build_basketball_signal_stats.py)
  const smartEdgeStats = signalStats?.smart_edge
  const seUnderData = smartEdgeStats?.under
  const seOverData = smartEdgeStats?.over
  const seUnderSample = seUnderData?.mkt_sample || seUnderData?.sample || 73
  const seUnderMktPct = seUnderData?.market_under_pct ?? 58.5
  const seUnderMktDelta = seUnderData?.avg_market_delta ?? -2.8
  const seOverSample = seOverData?.mkt_sample || seOverData?.sample || 109
  const seOverMktPct = seOverData?.market_over_pct ?? 69.7
  const seOverMktDelta = seOverData?.avg_market_delta ?? 7.6

  const { statsH = {}, statsA = {}, h2h = [], recentH = [], recentA = [], full_standings = [] } = match_center
  const resolvedStandings = (full_standings && full_standings.length > 0) ? full_standings : leagueStandings
  const sdiH = match_center.sdiH || primary.sdiH || consolidatedGame?.sdiH || null
  const sdiA = match_center.sdiA || primary.sdiA || consolidatedGame?.sdiA || null

  const gameStageRaw = consolidatedGame.stage || primary.stage || ''
  // Strip out league prefixes (e.g., 'BLNO - Semi-finals' -> 'Semi-finals')
  const gameStage = gameStageRaw.includes(' - ') ? gameStageRaw.split(' - ').pop().trim() : gameStageRaw
  const lowerStage = gameStageRaw.toLowerCase()
  const showStageBadge = gameStageRaw && (lowerStage.includes('final') || lowerStage.includes('place') || lowerStage.includes('playoff') || lowerStage.includes('championship'))

  const tip = predicted_result === 'HOME' ? '1' : '2'
  const isGraded = finalResult != null
  const isWin = isGraded && predicted_result === finalResult

  // Badge display rules:
  // - FT / graded games → never show badge (already done via isGraded/isFinishedStatus)
  // - Not Started, ADV available → hide badge (clean; it's expected)
  // - Not Started, SRS only but leagueHasAdv=true → show SRS warning (fallback, team missing from ADV)
  // - Not Started, SRS and leagueHasAdv=false → hide badge (expected, SRS-only league)
  const isFinished = isGraded || isFinishedStatus(finalStatus) || finalHomeScore !== undefined
  const hasAdvModel = advTotal != null
  const isSRSFallback = !hasAdvModel && leagueHasAdv   // ADV league but this game genuinely lacked ADV data
  const showBadge = !isFinished && isSRSFallback

  // Early-season low-trust flag: one or both teams have < 8 current-season games
  const earlySeasonFlag = Boolean(primary.early_season_flag)
  const homeSeasonGames = primary.home_season_games ?? statsH?.current_season_games ?? null
  const awaySeasonGames = primary.away_season_games ?? statsA?.current_season_games ?? null
  const showEarlySeasonBadge = !isFinished && earlySeasonFlag

  const isHomeStable = home_team_volatility != null && home_team_volatility <= 16.6
  const isAwayStable = away_team_volatility != null && away_team_volatility <= 16.6

  const predForBuffer = {
    ...primary,
    ...consolidatedGame,
    home_team: home_team || primary.home_team,
    away_team: away_team || primary.away_team,
    league_id: consolidatedGame.league_id || primary.league_id
  }
  const bufRatingObj = primary.buffer_tier
    ? { tier: primary.buffer_tier, score: primary.buffer_score ?? 0 }
    : (Array.isArray(teamLeaderboard) && teamLeaderboard.length > 0 ? computeBufferHitRateRating(predForBuffer, null, teamLeaderboard) : null)
  const isEliteBuffer = bufRatingObj?.tier === '[ELITE BUFFER]'
  const isStrongBuffer = bufRatingObj?.tier === '[STRONG BUFFER]'
  const bufScore = bufRatingObj?.score ?? 0
  const smartEdge = getSmartEdgeInfo(predForBuffer, null, teamLeaderboard)

  // Live dynamic segment stats from build_basketball_signal_stats.py
  const segStats = signalStats?.segments?.[smartEdge?.segment]

  let activeSample = seUnderSample
  let activeMktPct = seUnderMktPct
  let activeMktDelta = seUnderMktDelta

  if (segStats) {
    if (smartEdge?.signal === 'UNDER') {
      const uData = segStats.under
      if (smartEdge.tier === 'ULTRA' && uData?.ultra?.mkt_sample) {
        activeSample = uData.ultra.mkt_sample
        activeMktPct = uData.ultra.under_mkt_pct
        activeMktDelta = uData.ultra.avg_market_delta
      } else if (smartEdge.tier === 'ELITE' && uData?.elite?.mkt_sample) {
        activeSample = uData.elite.mkt_sample
        activeMktPct = uData.elite.under_mkt_pct
        activeMktDelta = uData.elite.avg_market_delta
      } else if (smartEdge.tier === 'STANDARD' && uData?.standard?.mkt_sample) {
        activeSample = uData.standard.mkt_sample
        activeMktPct = uData.standard.under_mkt_pct
        activeMktDelta = uData.standard.avg_market_delta
      } else {
        activeSample = uData?.mkt_sample || uData?.sample || seUnderSample
        activeMktPct = uData?.market_under_pct ?? seUnderMktPct
        activeMktDelta = uData?.avg_market_delta ?? seUnderMktDelta
      }
    } else if (smartEdge?.signal === 'OVER') {
      const oData = segStats.over
      activeSample = oData?.mkt_sample || oData?.sample || seOverSample
      activeMktPct = oData?.market_over_pct ?? seOverMktPct
      activeMktDelta = oData?.avg_market_delta ?? seOverMktDelta
    }
  } else if (smartEdge?.signal === 'UNDER') {
    if (smartEdge.tier === 'ULTRA' && seUnderData?.ultra?.mkt_sample) {
      activeSample = seUnderData.ultra.mkt_sample
      activeMktPct = seUnderData.ultra.under_mkt_pct
      activeMktDelta = seUnderData.ultra.avg_market_delta
    } else if (smartEdge.tier === 'ELITE' && seUnderData?.elite?.mkt_sample) {
      activeSample = seUnderData.elite.mkt_sample
      activeMktPct = seUnderData.elite.under_mkt_pct
      activeMktDelta = seUnderData.elite.avg_market_delta
    } else if (smartEdge.tier === 'STANDARD' && seUnderData?.standard?.mkt_sample) {
      activeSample = seUnderData.standard.mkt_sample
      activeMktPct = seUnderData.standard.under_mkt_pct
      activeMktDelta = seUnderData.standard.avg_market_delta
    } else {
      activeSample = seUnderData?.mkt_sample || seUnderData?.sample || 214
      activeMktPct = seUnderData?.market_under_pct ?? 60.3
      activeMktDelta = seUnderData?.avg_market_delta ?? -2.5
    }
  } else if (smartEdge?.signal === 'OVER') {
    activeSample = seOverData?.mkt_sample || seOverData?.sample || 168
    activeMktPct = seOverData?.market_over_pct ?? 64.3
    activeMktDelta = seOverData?.avg_market_delta ?? 5.7
  }

  const mbetThresh = primary.mbet_threshold || 6.5
  // High-Conviction MBET Policy: Only highlight plays when edge clears HIGH threshold (mbet + 1.5)
  const isHighEdgeUnder = Boolean(market_total && model_total && market_total > 50 && (market_total - model_total) >= (mbetThresh + 1.5)) || (decision === 'PLAY UNDER' && primary.confidence === 'HIGH')
  const isHighEdgeOver = (decision === 'PLAY OVER' && primary.confidence === 'HIGH') || Boolean(market_total && model_total && (model_total - market_total) >= (mbetThresh + 1.5))
  const effectiveDecision = isHighEdgeUnder ? 'PLAY UNDER' : (isHighEdgeOver ? 'PLAY OVER' : 'PASS')
  const bookmakerName = primary.bookmaker || (primary.odds_source && primary.odds_source !== 'BASELINE' && primary.odds_source !== 'AVERAGE' ? primary.odds_source : null)

  const getStabilityColor = (volatility) => {
    if (volatility == null) return 'inherit';
    if (volatility < 14.8) return '#10b981'; // Elite (Emerald)
    if (volatility <= 16.6) return '#38bdf8'; // Good/Stable (Sky Blue)
    return 'inherit';
  }

  const getStabilityTitle = (volatility) => {
    if (volatility == null) return '';
    if (volatility < 14.8) return `Elite Reliable (Volatility: ${volatility.toFixed(1)})`;
    if (volatility <= 16.6) return `Stable (Volatility: ${volatility.toFixed(1)})`;
    return '';
  }

  return (
    <>
      <div
        className={`match-row basketball ${open ? 'expanded' : ''}`}
        onClick={() => setOpen(!open)}
      >
        {/* TIME / STATUS COLUMN — same visual style as football HH:MM */}
        <div className="match-time">
          {/* kickoff_time stored as "18:30" (HH:MM). If present, show it; else show status text */}
          {time?.includes(':') ? (
            time.includes(' ') ? time.split(' ')[1] : time
          ) : (
            isFinishedStatus(finalStatus) ? 'FT'
              : formatStatus(finalStatus) || 'NS'
          )}
          {/* FT badge below kickoff time (like football graded rows) */}
          {time?.includes(':') && isFinishedStatus(finalStatus) && (
            <div className="live-indicator" style={{ color: '#94a3b8', fontSize: 10, fontWeight: 800 }}>FT</div>
          )}
          {time?.includes(':') && finalStatus && !isFinishedStatus(finalStatus) &&
            finalStatus !== 'Scheduled' && finalStatus !== 'Not Started' && (
              <div className="live-indicator" style={{ color: '#eab308', fontSize: 10, fontWeight: 800 }}>
                {formatStatus(finalStatus)}
              </div>
            )}
          {showBadge && (
            <div style={{
              marginTop: 2,
              fontSize: 7,
              fontWeight: 800,
              padding: '1px 2px',
              borderRadius: 2,
              display: 'inline-block',
              background: '#dc2626',
              color: '#fff',
              opacity: 0.9,
              textAlign: 'center',
              lineHeight: 1,
              title: 'ADV data missing for this team — using SRS fallback',
            }}>
              SRS ⚠
            </div>
          )}
          {showEarlySeasonBadge && (
            <div
              title={`Early season — ratings blended with prior season data (${homeSeasonGames ?? '?'} home gp / ${awaySeasonGames ?? '?'} away gp)`}
              style={{
                marginTop: 2,
                fontSize: 7,
                fontWeight: 800,
                padding: '1px 3px',
                borderRadius: 2,
                display: 'inline-block',
                background: '#d97706',
                color: '#fff',
                opacity: 0.9,
                textAlign: 'center',
                lineHeight: 1,
                cursor: 'help',
              }}
            >
              📊 EARLY
            </div>
          )}
          {!compactMode && altitudeTag && !isFinished && (
            <div
              title={`High Altitude Venue (${altitudeFt ? `${altitudeFt.toLocaleString()} ft` : '≥4,000 ft'}) — ${altitudeTag}`}
              style={{
                marginTop: 2,
                fontSize: 7,
                fontWeight: 800,
                padding: '1px 3px',
                borderRadius: 2,
                display: 'inline-block',
                background: isAltitudeAvoid ? '#dc2626' : '#15803d',
                color: '#fff',
                opacity: 0.9,
                textAlign: 'center',
                lineHeight: 1,
                cursor: 'help',
              }}
            >
              {isAltitudeAvoid ? '🏔️ AVOID' : '🏔️ OVER'}
            </div>
          )}
        </div>

        {/* TEAMS COLUMN */}
        <div className="teams">
          <div className="team-row" style={{ display: 'flex', alignItems: 'center' }}>
            <span className="team-name" title={getStabilityTitle(home_team_volatility)} style={{
              fontWeight: (isGraded && finalHomeScore > finalAwayScore) ? 700 : 400,
              color: getStabilityColor(home_team_volatility),
              flex: 'initial',
              textAlign: 'left',
              marginRight: 6,
              cursor: isHomeStable ? 'help' : 'inherit'
            }}>
              {home_team}
            </span>
            {finalHomeScore !== undefined && (
              <span style={{ marginLeft: 'auto', fontWeight: 700, fontSize: 13, color: (isGraded && finalHomeScore > finalAwayScore) ? '#15803d' : '#64748b' }}>
                {finalHomeScore}
              </span>
            )}
          </div>
          <div className="team-row" style={{ display: 'flex', alignItems: 'center' }}>
            <span className="team-name" title={getStabilityTitle(away_team_volatility)} style={{
              fontWeight: (isGraded && finalAwayScore > finalHomeScore) ? 700 : 400,
              color: getStabilityColor(away_team_volatility),
              flex: 'initial',
              textAlign: 'left',
              marginRight: 6,
              cursor: isAwayStable ? 'help' : 'inherit'
            }}>
              {away_team}
            </span>
            {finalAwayScore !== undefined && (
              <span style={{ marginLeft: 'auto', fontWeight: 700, fontSize: 13, color: (isGraded && finalAwayScore > finalHomeScore) ? '#15803d' : '#64748b' }}>
                {finalAwayScore}
              </span>
            )}
          </div>
          {!compactMode && (
          <div className="bball-row-badges">
            {isClash && (
              <span
                style={{ fontSize: '11px', lineHeight: 1, cursor: 'help' }}
                title={`Clash Profile (${clashTrigger}): ${clashSample}-game audit confirms ${clashUnderPct}% historical Under rate (avg ${clashDelta} pts)`}
              >
                ⚠️
              </span>
            )}
            {isShootout && (
              <span
                style={{ fontSize: '11px', lineHeight: 1, cursor: 'help' }}
                title={`Shootout Profile (${shootoutTrigger}): Empirical audit confirms ${shootoutMktPct}% Over market line (+${shootoutMktDelta} pts)`}
              >
                🔥
              </span>
            )}
            {!compactMode && isEliteBuffer && (
              <span
                className="compact-hide-floor"
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 800,
                  background: 'rgba(16, 185, 129, 0.15)',
                  color: '#10b981',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  borderRadius: '3px',
                  padding: '1px 4px',
                  cursor: 'help'
                }}
                title={`Historical Buffer Hit Rate: Elite (${bufScore}/32, Floor: ${(model_total - 5.0).toFixed(1)} pts)`}
              >
                🛡️ Elite Floor
              </span>
            )}
            {!compactMode && isStrongBuffer && (
              <span
                className="compact-hide-floor"
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 800,
                  background: 'rgba(56, 189, 248, 0.15)',
                  color: '#0284c7',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  borderRadius: '3px',
                  padding: '1px 4px',
                  cursor: 'help'
                }}
                title={`Historical Buffer Hit Rate: Strong (${bufScore}/32, Floor: ${(model_total - 5.0).toFixed(1)} pts)`}
              >
                🛡️ Strong Floor
              </span>
            )}
            {isMismatch && (
              <span
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 700,
                  background: 'rgba(245, 158, 11, 0.12)',
                  color: '#f59e0b',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  borderRadius: '3px',
                  padding: '1px 4px',
                }}
              >
                Mismatch
              </span>
            )}
            {!compactMode && model_agreement === 'CONFIRMED_OVER' && (
              <span
                className="compact-hide-agreement"
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 800,
                  background: 'rgba(16, 185, 129, 0.15)',
                  color: '#10b981',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  borderRadius: '3px',
                  padding: '1px 4px',
                  cursor: 'help'
                }}
                title={`Dual Model Agreement: Both ADV (${advTotal?.toFixed(1)}) and SRS (${srsTotal?.toFixed(1)}) confirm OVER (Divergence: ${model_divergence ?? Math.abs((advTotal || 0) - (srsTotal || 0)).toFixed(1)} pts)`}
              >
                🎯 DUAL OVER
              </span>
            )}
            {!compactMode && model_agreement === 'CONFIRMED_UNDER' && (
              <span
                className="compact-hide-agreement"
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 800,
                  background: 'rgba(16, 185, 129, 0.15)',
                  color: '#10b981',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  borderRadius: '3px',
                  padding: '1px 4px',
                  cursor: 'help'
                }}
                title={`Dual Model Agreement: Both ADV (${advTotal?.toFixed(1)}) and SRS (${srsTotal?.toFixed(1)}) confirm UNDER (Divergence: ${model_divergence ?? Math.abs((advTotal || 0) - (srsTotal || 0)).toFixed(1)} pts)`}
              >
                🎯 DUAL UNDER
              </span>
            )}
            {!compactMode && model_agreement === 'DISCORDANT' && (
              <span
                className="compact-hide-agreement"
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 800,
                  background: 'rgba(245, 158, 11, 0.15)',
                  color: '#f59e0b',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  borderRadius: '3px',
                  padding: '1px 4px',
                  cursor: 'help'
                }}
                title={`Models Diverge (${model_divergence ?? Math.abs((advTotal || 0) - (srsTotal || 0)).toFixed(1)} pts): ADV (${advTotal?.toFixed(1)}) vs SRS (${srsTotal?.toFixed(1)}). Conservative model selected.`}
              >
                ⚡ DISCORDANT
              </span>
            )}
            {altitudeTag && (
              <span
                style={{
                  fontSize: '9.5px',
                  lineHeight: 1,
                  fontWeight: 800,
                  background: isAltitudeAvoid ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                  color: isAltitudeAvoid ? '#ef4444' : '#10b981',
                  border: `1px solid ${isAltitudeAvoid ? 'rgba(239, 68, 68, 0.35)' : 'rgba(16, 185, 129, 0.35)'}`,
                  borderRadius: '3px',
                  padding: '1px 4px',
                  cursor: 'help'
                }}
                title={`High Altitude Venue (${altitudeFt ? `${altitudeFt.toLocaleString()} ft` : '≥4,000 ft'}): Empirical audit shows extreme scoring volatility (+4.6 pts avg) & market mispricing. ${isAltitudeAvoid ? 'Model Unders and high-total Overs have negative ROI. Default policy: PASS / AVOID.' : 'Market total ≤ 145.5 qualifies for model OVER.'}`}
              >
                {isAltitudeAvoid ? '🏔️ [AVOID - ALTITUDE]' : '🏔️ [ALTITUDE - OVER]'}
              </span>
            )}
            {filterMc !== 'all' && mc_sim && (() => {
              const mcRes = evalMcBand(mc_sim, home_team, away_team, filterMc, {
                game: { ...consolidatedGame, ...primary },
                earlySeasonFlag: Boolean(primary?.early_season_flag ?? consolidatedGame?.early_season_flag),
                leagueTier: primary?.league_tier || consolidatedGame?.league_tier || null,
              })
              if (!mcRes.match) return null
              const cfg = mcRes.cfg
              return (
                <span
                  style={{
                    fontSize: '9.5px',
                    lineHeight: 1,
                    fontWeight: 800,
                    background: `${cfg.border}22`,
                    color: cfg.border,
                    border: `1px solid ${cfg.border}59`,
                    borderRadius: '3px',
                    padding: '1px 5px',
                  }}
                  title={`Active MC Band (${mc_sim.n_sims?.toLocaleString() || '4,000'} Student-t sims): ${mcRes.hits.map(h => h.text).join(' | ')}`}
                >
                  {mcRes.hits.map(h => h.text).join(' · ')}
                </span>
              )
            })()}
            {mc_sim && market_total > 40 && (() => {
              const mcObj = {
                mc_sim,
                market_total,
                model_total,
                early_season_flag: primary?.early_season_flag ?? consolidatedGame?.early_season_flag,
                model_divergence: primary?.model_divergence ?? consolidatedGame?.model_divergence,
                adv_total: primary?.adv_total ?? consolidatedGame?.adv_total,
                srs_total: primary?.srs_total ?? consolidatedGame?.srs_total,
              }
              const mcEdge = evalMcTotalEdge(mcObj, 'all')
              if (mcEdge.absDiff == null) return null
              const isStrongGt12 = evalMcTotalEdge(mcObj, 'gt_12').match
              const showBadge = filterMcEdge !== 'all' || isStrongGt12
              if (!showBadge) return null
              const sideShort = mcEdge.side === 'OVER' ? 'OV' : mcEdge.side === 'UNDER' ? 'UN' : 'EQ'
              const sidePct = mcEdge.side === 'OVER' ? mcEdge.ovPct : mcEdge.side === 'UNDER' ? mcEdge.unPct : null
              const ancShort = mcEdge.anchor === 'indep_boxscore_bindex' ? 'Boxscore+BIdx' : mcEdge.anchor === 'indep_gamelog_srs' ? 'GameLog' : 'Fallback'
              const badgeColor = mcEdge.absDiff > 12.0
                ? (mcEdge.side === 'OVER' ? '#10b981' : '#38bdf8')
                : (mcEdge.absDiff > 8.0 && mcEdge.absDiff <= 12.0)
                  ? '#f59e0b'
                  : mcEdge.absDiff <= 3.0
                    ? '#94a3b8'
                    : '#38bdf8'
              return (
                <span
                  style={{
                    fontSize: '9.5px',
                    lineHeight: 1,
                    fontWeight: 800,
                    background: `${badgeColor}20`,
                    color: badgeColor,
                    border: `1px solid ${badgeColor}55`,
                    borderRadius: '3px',
                    padding: '1px 5px',
                    cursor: 'help',
                  }}
                  title={`MC Total ${mcEdge.mcTot.toFixed(1)} vs Market ${mcEdge.mkt.toFixed(1)} (${mcEdge.diff > 0 ? '+' : ''}${mcEdge.diff.toFixed(1)} pts) · Anchor: ${ancShort}${sidePct != null ? ` · MC ${mcEdge.side} ${sidePct}%` : ''}`}
                >
                  MC {mcEdge.mcTot.toFixed(1)} ({mcEdge.diff > 0 ? '+' : ''}{mcEdge.diff.toFixed(1)} · {sideShort}{sidePct != null ? ` ${sidePct}%` : ''})
                </span>
              )
            })()}
            {filterFibaEdge !== 'all' && (() => {
              const fe = evalFibaEdge(primary?.market_total ? primary : consolidatedGame, filterFibaEdge, {
                leagueTier: primary?.league_tier || consolidatedGame?.league_tier || null,
                gradedH: primary?.graded_h ?? consolidatedGame?.graded_h,
                gradedA: primary?.graded_a ?? consolidatedGame?.graded_a,
              })
              if (!fe) return null
              const isOver = fe.signal === 'OVER'
              const badgeColor = isOver ? '#10b981' : '#38bdf8'
              return (
                <span
                  style={{
                    fontSize: '9.5px',
                    lineHeight: 1,
                    fontWeight: 800,
                    background: `${badgeColor}20`,
                    color: badgeColor,
                    border: `1px solid ${badgeColor}55`,
                    borderRadius: '3px',
                    padding: '1px 5px',
                    cursor: 'help',
                  }}
                  title={`${fe.trigger_label} (${fe.win_rate}) · Bet ${fe.signal}`}
                >
                  {fe.tag} · {fe.win_rate.split(' ')[0]} {fe.win_rate.match(/\(([^)]+)\)/)?.[1] || ''}
                </span>
              )
            })()}
            {filterHcpEv && (() => {
              const hEv = evalHandicapEv(primary?.handicap_ev ? primary : consolidatedGame)
              if (!hEv.match) return null
              const bp = hEv.bestPlay
              const tagColor = bp.tag === 'SWEET_SPOT' ? '#10b981' : bp.tag === 'CONVERGENT' ? '#10b981' : bp.tag === 'ALT_TAIL' ? '#38bdf8' : '#f59e0b'
              return (
                <span
                  style={{
                    fontSize: '9.5px',
                    lineHeight: 1,
                    fontWeight: 800,
                    background: `${tagColor}22`,
                    color: tagColor,
                    border: `1px solid ${tagColor}59`,
                    borderRadius: '3px',
                    padding: '1px 5px',
                    cursor: 'help',
                  }}
                  title={`Handicap +EV [${bp.tag}] · ${bp.book} (${bp.book_count} books${bp.pin_odd ? `, Pin ${bp.pin_odd}` : `, Med ${bp.median_odd}`}) · EV_mkt ${bp.ev_mkt_pct != null ? `${bp.ev_mkt_pct > 0 ? '+' : ''}${bp.ev_mkt_pct}%` : '—'} · EV_ind ${bp.ev_ind_pct != null ? `${bp.ev_ind_pct > 0 ? '+' : ''}${bp.ev_ind_pct}%` : '—'}`}
                >
                  ⚖️ {bp.label} @{bp.odd} ({bp.ev_pct > 0 ? '+' : ''}{bp.ev_pct}%)
                </span>
              )
            })()}

          </div>
          )}
        </div>



        {/* 12 COLUMN */}
        <div className="stat-col center match-12-col">
          <div className="prob-box-1x2">
            <div className="p-item h" style={{ width: '38px' }}>{probs_1x2.home ? Math.round(probs_1x2.home) : 0}%</div>
            <div className="p-item a" style={{ width: '38px' }}>{probs_1x2.away ? Math.round(probs_1x2.away) : 0}%</div>
          </div>
        </div>

        {/* MODEL COLUMN — Conservative Selected total + secondary model flag below */}
        <div className="stat-col center match-model-col">
          <div className={`bball-model-box ${effectiveDecision === 'PLAY OVER' ? 'over' : effectiveDecision === 'PLAY UNDER' ? 'under' : ''}`} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', lineHeight: 1 }}>
            <span style={{ fontSize: hasBothModels ? '0.9em' : 'inherit', marginTop: hasBothModels ? 1 : 0 }}>
              {model_total > 0 ? model_total.toFixed(1) : '—'}
            </span>
            {hasBothModels && (
              <span style={{ fontSize: 7, fontWeight: 800, marginTop: 2, opacity: 0.85 }}>
                {secondaryLabel} {secondaryValue?.toFixed(1)}
              </span>
            )}
          </div>
        </div>

        {/* xPTS COLUMN */}
        <div className="stat-col center match-xpts match-xpts-col">
          <div className="bball-xpts-box" style={{ flexDirection: 'column', alignItems: 'center', gap: '2px', padding: '4px 12px' }}>
            <span style={{ fontWeight: tip === '1' ? 800 : 500, opacity: tip === '1' ? 1 : 0.7 }}>
              {xpts_h.toFixed(1)}
            </span>
            <span style={{ fontWeight: tip === '2' ? 800 : 500, opacity: tip === '2' ? 1 : 0.7 }}>
              {xpts_a.toFixed(1)}
            </span>
          </div>
        </div>
      </div>

      {open && (
        <div className="match-detail-container bball-details">
          <div className="tab-nav">
            <button className={activeTab === 'stats' ? 'active' : ''} onClick={(e) => { e.stopPropagation(); setActiveTab('stats') }}>TEAM STATS</button>
            {((isGraded && (periodColumns.length > 0 || (boxscore?.home && boxscore?.away))) || (seasonBoxscore?.home && seasonBoxscore?.away)) && (
              <button className={activeTab === 'boxscore' ? 'active' : ''} onClick={(e) => { e.stopPropagation(); setActiveTab('boxscore') }}>BOX SCORE</button>
            )}
            <button className={activeTab === 'h2h' ? 'active' : ''} onClick={(e) => { e.stopPropagation(); setActiveTab('h2h') }}>LAST 5 H2H</button>
            <button className={activeTab === 'standings' ? 'active' : ''} onClick={(e) => { e.stopPropagation(); setActiveTab('standings') }}>STANDINGS</button>
            <button className={activeTab === 'probabilities' ? 'active' : ''} onClick={(e) => { e.stopPropagation(); setActiveTab('probabilities') }}>PROBABILITIES</button>
          </div>

          <div className="tab-content border-top">
            {activeTab === 'stats' && (
              <div className="tab-stats">
                <div className="stats-header">
                  <span className="sh-team">{home_team}</span>
                  <span className="sh-title">BY THE NUMBERS</span>
                  <span className="sh-team">{away_team}</span>
                </div>
                {gameStageRaw && (
                  <div style={{ textAlign: 'center', fontSize: 11, fontWeight: 700, color: '#3b82f6', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {gameStageRaw}
                  </div>
                )}
                <div className="stats-body">
                  <StatRow label="Matches Played" home={statsH.played} away={statsA.played} />
                  <StatRow label="Win %" home={statsH.win_pct ? `${(statsH.win_pct * 100).toFixed(0)}%` : '-'} away={statsA.win_pct ? `${(statsA.win_pct * 100).toFixed(0)}%` : '-'} />
                  <StatRow label="Off Rating (per 100)" home={statsH.scored} away={statsA.scored} highlight="high" title="Offensive Rating: Points scored per 100 possessions (model rating)" />
                  <StatRow label="Def Rating (per 100)" home={statsH.conceded} away={statsA.conceded} highlight="low" title="Defensive Rating: Points allowed per 100 possessions (model rating)" />
                  <StatRow label="Scoring Volatility" home={home_team_volatility != null ? home_team_volatility.toFixed(1) : '-'} away={away_team_volatility != null ? away_team_volatility.toFixed(1) : '-'} highlight="low" />
                  {(statsH.adj_t != null || statsA.adj_t != null) && (
                    <StatRow
                      label="Tempo (Adj. Pace)"
                      home={statsH.adj_t != null ? statsH.adj_t.toFixed(1) : '-'}
                      away={statsA.adj_t != null ? statsA.adj_t.toFixed(1) : '-'}
                      title="Adjusted Pace: Possessions per game"
                    />
                  )}
                  {(statsH.ts_pct != null || statsA.ts_pct != null) && (
                    <StatRow
                      label="True Shooting %"
                      home={statsH.ts_pct != null ? `${(statsH.ts_pct <= 1 ? statsH.ts_pct * 100 : statsH.ts_pct).toFixed(1)}%` : '-'}
                      away={statsA.ts_pct != null ? `${(statsA.ts_pct <= 1 ? statsA.ts_pct * 100 : statsA.ts_pct).toFixed(1)}%` : '-'}
                      highlight="high"
                    />
                  )}
                  {(statsH.opp_ts_pct != null || statsA.opp_ts_pct != null) && (
                    <StatRow
                      label="Opp TS% Allowed"
                      home={statsH.opp_ts_pct != null ? `${(statsH.opp_ts_pct <= 1 ? statsH.opp_ts_pct * 100 : statsH.opp_ts_pct).toFixed(1)}%` : '-'}
                      away={statsA.opp_ts_pct != null ? `${(statsA.opp_ts_pct <= 1 ? statsA.opp_ts_pct * 100 : statsA.opp_ts_pct).toFixed(1)}%` : '-'}
                      highlight="low"
                    />
                  )}
                  {(statsH.orb_rate != null || statsA.orb_rate != null) && (
                    <StatRow
                      label="Off Rebound %"
                      home={statsH.orb_rate != null ? `${(statsH.orb_rate <= 1 ? statsH.orb_rate * 100 : statsH.orb_rate).toFixed(1)}%` : '-'}
                      away={statsA.orb_rate != null ? `${(statsA.orb_rate <= 1 ? statsA.orb_rate * 100 : statsA.orb_rate).toFixed(1)}%` : '-'}
                      highlight="high"
                    />
                  )}
                  {(statsH.tov_rate != null || statsA.tov_rate != null) && (
                    <StatRow
                      label="Turnover %"
                      home={statsH.tov_rate != null ? `${(statsH.tov_rate <= 1 ? statsH.tov_rate * 100 : statsH.tov_rate).toFixed(1)}%` : '-'}
                      away={statsA.tov_rate != null ? `${(statsA.tov_rate <= 1 ? statsA.tov_rate * 100 : statsA.tov_rate).toFixed(1)}%` : '-'}
                      highlight="low"
                    />
                  )}
                  {(statsH.sos != null || statsA.sos != null) && (
                    <StatRow
                      label="Strength of Sched."
                      home={statsH.sos != null ? (statsH.sos > 0 ? `+${statsH.sos.toFixed(1)}` : statsH.sos.toFixed(1)) : '-'}
                      away={statsA.sos != null ? (statsA.sos > 0 ? `+${statsA.sos.toFixed(1)}` : statsA.sos.toFixed(1)) : '-'}
                      highlight="high"
                      title="Strength of Schedule (SOS): Net relative opponent efficiency"
                    />
                  )}
                  {(() => {
                    const hStat = teamLeaderboard?.find(t => t.name === home_team);
                    const aStat = teamLeaderboard?.find(t => t.name === away_team);
                    const hMae = isAdvanced ? (hStat?.adv?.mae ?? hStat?.srs?.mae) : hStat?.srs?.mae;
                    const aMae = isAdvanced ? (aStat?.adv?.mae ?? aStat?.srs?.mae) : aStat?.srs?.mae;
                    const hDelta = isAdvanced ? (hStat?.adv?.avg_signed_delta ?? hStat?.srs?.avg_signed_delta) : hStat?.srs?.avg_signed_delta;
                    const aDelta = isAdvanced ? (aStat?.adv?.avg_signed_delta ?? aStat?.srs?.avg_signed_delta) : aStat?.srs?.avg_signed_delta;

                    return (
                      <>
                        {(hMae != null || aMae != null) && (
                          <StatRow label="Team MAE" home={hMae != null ? hMae.toFixed(1) : '-'} away={aMae != null ? aMae.toFixed(1) : '-'} highlight="low" />
                        )}
                        {(hDelta != null || aDelta != null) && (
                          <StatRow label="Team ±Δ (Bias)" home={hDelta != null ? (hDelta > 0 ? `+${hDelta.toFixed(1)}` : hDelta.toFixed(1)) : '-'} away={aDelta != null ? (aDelta > 0 ? `+${aDelta.toFixed(1)}` : aDelta.toFixed(1)) : '-'} />
                        )}
                      </>
                    );
                  })()}
                  {(() => {
                    const getRiskColor = (risk) => {
                      if (risk === 'RED' || risk === 'HIGH') return '#ef4444'
                      if (risk === 'AMBER' || risk === 'MODERATE') return '#eab308'
                      return '#22c55e'
                    }
                    const hLabel = sdiH ? `${sdiH.top1_pct ?? sdiH.avg_top1_pct ?? sdiH.avg_sdi}% (${sdiH.risk_label || 'BALANCED'})` : '-'
                    const aLabel = sdiA ? `${sdiA.top1_pct ?? sdiA.avg_top1_pct ?? sdiA.avg_sdi}% (${sdiA.risk_label || 'BALANCED'})` : '-'
                    const formatPlayer = (sdi) => {
                      if (!sdi?.top_players?.[0]) return null
                      const p = sdi.top_players[0]
                      if (p.ppg != null) return `${p.name} (${p.ppg} PPG)`
                      if (p.times_top2 != null) return `${p.name} (${p.times_top2}x top scorer)`
                      return p.name
                    }
                    const hPlayer = formatPlayer(sdiH)
                    const aPlayer = formatPlayer(sdiA)

                    // Playmaker Dependency (Top-1 Offensive Share: Pts + 2.15*Ast)
                    const getCreatorShare = (sdi) => sdi?.avg_top1_off_share ?? sdi?.avg_off_share ?? null
                    const hShare = getCreatorShare(sdiH)
                    const aShare = getCreatorShare(sdiA)
                    const hasPlaymakerData = (hShare != null || aShare != null)
                    const hPlaymaker = hShare != null ? `${hShare}% (${sdiH?.playmaker_risk || 'MODERATE'})` : '—'
                    const aPlaymaker = aShare != null ? `${aShare}% (${sdiA?.playmaker_risk || 'MODERATE'})` : '—'
                    const formatCreator = (sdi) => {
                      if (!sdi?.top_creator) return null
                      const share = getCreatorShare(sdi)
                      return share != null ? `🎯 ${sdi.top_creator} (${share}% creator share)` : `🎯 ${sdi.top_creator}`
                    }
                    const hCreator = formatCreator(sdiH)
                    const aCreator = formatCreator(sdiA)
                    const isHighRiskH = sdiH?.playmaker_risk === 'HIGH'
                    const isHighRiskA = sdiA?.playmaker_risk === 'HIGH'

                    return (
                      <>
                        <StatRow
                          label="Star Dependency (SDI)"
                          home={hLabel}
                          away={aLabel}
                          homeColor={sdiH ? getRiskColor(sdiH.risk) : undefined}
                          awayColor={sdiA ? getRiskColor(sdiA.risk) : undefined}
                          title="Star Dependency Index: % of scoring concentrated in top player. >=55% indicates high single-player dependency."
                        />
                        {(hPlayer || aPlayer) && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8', padding: '2px 8px 6px', fontStyle: 'italic' }}>
                            <span>{hPlayer ? `⭐ ${hPlayer}` : ''}</span>
                            <span style={{ textAlign: 'right' }}>{aPlayer ? `⭐ ${aPlayer}` : ''}</span>
                          </div>
                        )}
                        {hasPlaymakerData && (
                          <>
                            <StatRow
                              label="Creator Dependency"
                              home={hPlaymaker}
                              away={aPlaymaker}
                              homeColor={isHighRiskH ? '#ef4444' : (sdiH?.playmaker_risk === 'LOW' ? '#22c55e' : '#eab308')}
                              awayColor={isHighRiskA ? '#ef4444' : (sdiA?.playmaker_risk === 'LOW' ? '#22c55e' : '#eab308')}
                              title="Playmaker Dependency: % of total points created via scoring + assists (Pts + 2.15*Ast) / Team Pts by the primary creator. >=38.8% indicates single-creator heliocentric risk."
                            />
                            {(hCreator || aCreator) && (
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8', padding: '0 8px 6px', fontStyle: 'italic' }}>
                                <span style={{ color: isHighRiskH ? '#f87171' : undefined }}>{hCreator || ''}</span>
                                <span style={{ textAlign: 'right', color: isHighRiskA ? '#f87171' : undefined }}>{aCreator || ''}</span>
                              </div>
                            )}
                          </>
                        )}
                        {(isHighRiskH || isHighRiskA) && edge > 0 && (
                          <div style={{
                            margin: '4px 8px 8px',
                            padding: '6px 10px',
                            background: 'rgba(239, 68, 68, 0.12)',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            borderRadius: '6px',
                            fontSize: '11px',
                            color: '#fca5a5',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}>
                            <span>⚠️</span>
                            <span><strong>Playmaker Trap Risk:</strong> {isHighRiskH && isHighRiskA ? 'Both teams rely' : (isHighRiskH ? home_team : away_team) + ' relies'} on a single primary creator (≥38.8% offensive responsibility).</span>
                          </div>
                        )}
                        {altitudeTag && (
                          <div style={{
                            margin: '4px 8px 8px',
                            padding: '6px 10px',
                            background: isAltitudeAvoid ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.12)',
                            border: `1px solid ${isAltitudeAvoid ? 'rgba(239, 68, 68, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
                            borderRadius: '6px',
                            fontSize: '11px',
                            color: isAltitudeAvoid ? '#fca5a5' : '#86efac',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}>
                            <span>🏔️</span>
                            <span>
                              <strong>{isAltitudeAvoid ? 'High Altitude Warning (AVOID):' : 'Altitude Opportunity:'}</strong> {home_team} plays at high elevation ({altitudeFt ? `${altitudeFt.toLocaleString()} ft` : '≥4,000 ft'}). {isAltitudeAvoid ? 'Audit reveals extreme total volatility (+4.6 pts avg) and negative ROI on Unders / high-total Overs. Recommendation: PASS.' : 'Market total ≤ 145.5 historical win rate: 83.3% (+15.8 pt cover margin).'}
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {activeTab === 'boxscore' && (
              <div className="tab-boxscore">
                {isGraded && periodColumns.length > 0 && (
                  <div className="period-box-score">
                    <div
                      className="pbs-grid"
                      style={{ gridTemplateColumns: `minmax(100px, 1.8fr) repeat(${periodColumns.length}, minmax(34px, 1fr)) minmax(40px, 1fr)` }}
                    >
                      <div className="pbs-cell pbs-head pbs-team">PERIOD SCORES</div>
                      {periodColumns.map(p => (
                        <div key={p.label} className="pbs-cell pbs-head">{p.label}</div>
                      ))}
                      <div className="pbs-cell pbs-head pbs-total">T</div>

                      <div className={`pbs-cell pbs-team ${finalHomeScore > finalAwayScore ? 'pbs-win' : ''}`}>{home_team}</div>
                      {periodColumns.map(p => (
                        <div key={`${p.label}-h`} className={`pbs-cell ${p.home > p.away ? 'pbs-win' : ''}`}>{p.home}</div>
                      ))}
                      <div className={`pbs-cell pbs-total ${finalHomeScore > finalAwayScore ? 'pbs-win' : ''}`}>{finalHomeScore}</div>

                      <div className={`pbs-cell pbs-team ${finalAwayScore > finalHomeScore ? 'pbs-win' : ''}`}>{away_team}</div>
                      {periodColumns.map(p => (
                        <div key={`${p.label}-a`} className={`pbs-cell ${p.away > p.home ? 'pbs-win' : ''}`}>{p.away}</div>
                      ))}
                      <div className={`pbs-cell pbs-total ${finalAwayScore > finalHomeScore ? 'pbs-win' : ''}`}>{finalAwayScore}</div>
                    </div>
                  </div>
                )}

                {(() => {
                  const activeBox = (isGraded && boxscore?.home && boxscore?.away)
                    ? boxscore
                    : ((seasonBoxscore?.home && seasonBoxscore?.away) ? seasonBoxscore : null)
                  if (!activeBox) return null
                  const isMatchStats = activeBox === boxscore
                  const bh = activeBox.home
                  const ba = activeBox.away
                  const fmtCnt = (v) => (v == null ? null : (Number.isInteger(v) ? v : Number(v).toFixed(1)))
                  const h2m = (bh.fgm != null && bh.tpm != null) ? Math.max(0, bh.fgm - bh.tpm) : null
                  const h2a = (bh.fga != null && bh.tpa != null) ? Math.max(0, bh.fga - bh.tpa) : null
                  const a2m = (ba.fgm != null && ba.tpm != null) ? Math.max(0, ba.fgm - ba.tpm) : null
                  const a2a = (ba.fga != null && ba.tpa != null) ? Math.max(0, ba.fga - ba.tpa) : null
                  const h2p = (h2m != null && h2a > 0) ? (h2m / h2a) * 100 : null
                  const a2p = (a2m != null && a2a > 0) ? (a2m / a2a) * 100 : null

                  return (
                    <div className="bs-stats-card">
                      <div className="bs-section-label">
                        {isMatchStats ? 'STATISTICS' : `SEASON AVERAGES (${bh.games ?? '—'}G vs ${ba.games ?? '—'}G)`}
                      </div>

                      {bh.fg_pct != null && ba.fg_pct != null && (
                        <div className="bs-donut-row">
                          <ShootingDonut pct={bh.fg_pct} made={fmtCnt(bh.fgm)} att={fmtCnt(bh.fga)} color="#84cc16" />
                          <div className="bs-donut-center">FIELD GOALS</div>
                          <ShootingDonut pct={ba.fg_pct} made={fmtCnt(ba.fgm)} att={fmtCnt(ba.fga)} color="#ef4444" />
                        </div>
                      )}

                      <div className="bs-bars-group">
                        {bh.tp_pct != null && ba.tp_pct != null && (
                          <SplitBarRow
                            label="3 POINTS"
                            homeLabel={`${bh.tp_pct.toFixed(1)}%`}
                            awayLabel={`${ba.tp_pct.toFixed(1)}%`}
                            homeSub={`${fmtCnt(bh.tpm)}/${fmtCnt(bh.tpa)}`}
                            awaySub={`${fmtCnt(ba.tpm)}/${fmtCnt(ba.tpa)}`}
                            homeRatio={bh.tp_pct / 100}
                            awayRatio={ba.tp_pct / 100}
                          />
                        )}
                        {h2p != null && a2p != null && (
                          <SplitBarRow
                            label="2 POINTS"
                            homeLabel={`${h2p.toFixed(1)}%`}
                            awayLabel={`${a2p.toFixed(1)}%`}
                            homeSub={`${fmtCnt(h2m)}/${fmtCnt(h2a)}`}
                            awaySub={`${fmtCnt(a2m)}/${fmtCnt(a2a)}`}
                            homeRatio={h2p / 100}
                            awayRatio={a2p / 100}
                          />
                        )}
                        {bh.ft_pct != null && ba.ft_pct != null && (
                          <SplitBarRow
                            label="FREE THROWS"
                            homeLabel={`${bh.ft_pct.toFixed(1)}%`}
                            awayLabel={`${ba.ft_pct.toFixed(1)}%`}
                            homeSub={`${fmtCnt(bh.ftm)}/${fmtCnt(bh.fta)}`}
                            awaySub={`${fmtCnt(ba.ftm)}/${fmtCnt(ba.fta)}`}
                            homeRatio={bh.ft_pct / 100}
                            awayRatio={ba.ft_pct / 100}
                          />
                        )}
                      </div>

                      <div className="bs-bars-group bs-counting-group">
                        {bh.reb != null && ba.reb != null && (
                          <SplitBarRow
                            label="REBOUNDS"
                            homeLabel={fmtCnt(bh.reb)}
                            awayLabel={fmtCnt(ba.reb)}
                            homeSub={bh.orb != null ? `${fmtCnt(bh.orb)} OFF` : null}
                            awaySub={ba.orb != null ? `${fmtCnt(ba.orb)} OFF` : null}
                            homeRatio={bh.reb / Math.max(1, bh.reb + ba.reb)}
                            awayRatio={ba.reb / Math.max(1, bh.reb + ba.reb)}
                          />
                        )}
                        {bh.ast != null && ba.ast != null && (
                          <SplitBarRow
                            label="ASSISTS"
                            homeLabel={fmtCnt(bh.ast)}
                            awayLabel={fmtCnt(ba.ast)}
                            homeRatio={bh.ast / Math.max(1, bh.ast + ba.ast)}
                            awayRatio={ba.ast / Math.max(1, bh.ast + ba.ast)}
                          />
                        )}
                        {bh.tov != null && ba.tov != null && (
                          <SplitBarRow
                            label="TURNOVERS"
                            homeLabel={fmtCnt(bh.tov)}
                            awayLabel={fmtCnt(ba.tov)}
                            homeRatio={bh.tov / Math.max(1, bh.tov + ba.tov)}
                            awayRatio={ba.tov / Math.max(1, bh.tov + ba.tov)}
                          />
                        )}
                        {bh.stl != null && ba.stl != null && (
                          <SplitBarRow
                            label="STEALS"
                            homeLabel={fmtCnt(bh.stl)}
                            awayLabel={fmtCnt(ba.stl)}
                            homeRatio={bh.stl / Math.max(1, bh.stl + ba.stl)}
                            awayRatio={ba.stl / Math.max(1, bh.stl + ba.stl)}
                          />
                        )}
                        {bh.blk != null && ba.blk != null && (
                          <SplitBarRow
                            label="BLOCKS"
                            homeLabel={fmtCnt(bh.blk)}
                            awayLabel={fmtCnt(ba.blk)}
                            homeRatio={bh.blk / Math.max(1, bh.blk + ba.blk)}
                            awayRatio={ba.blk / Math.max(1, bh.blk + ba.blk)}
                          />
                        )}
                      </div>
                    </div>
                  )
                })()}
              </div>
            )}

            {activeTab === 'h2h' && (
              <div className="tab-h2h">
                <div className="h2h-container">
                  <div className="h2h-block">
                    <div className="h2h-section-title">Head to Head</div>
                    {h2h.length === 0 ? <div className="no-data">No recent H2H data.</div> : (
                      h2h.slice(0, 5).map((h, i) => (
                        <div key={i} className="h2h-row">
                          <div className="h2h-date">{h.date?.split('T')[0]}</div>
                          <div className="h2h-team">{h.teams.home.name}</div>
                          <div className="h2h-score">{h.scores.home.total} : {h.scores.away.total}</div>
                          <div className="h2h-team right">{h.teams.away.name}</div>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="h2h-block">
                    <div className="h2h-section-title">Recent Form</div>
                    <div className="form-columns">
                      <RecentFormColumn teamName={home_team} fixtures={recentH} />
                      <RecentFormColumn teamName={away_team} fixtures={recentA} />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'standings' && (
              <div className="tab-standings" style={{ maxWidth: '600px', margin: '0 auto' }}>
                {(() => {
                  const { bestHome, bestAway } = resolveStandingsTargets(resolvedStandings, home_team, away_team)
                  const hRank = bestHome ? `#${bestHome.position}` : '-'
                  const aRank = bestAway ? `#${bestAway.position}` : '-'
                  return (
                    <>
                      <div className="standings-cards" style={{ marginBottom: 20 }}>
                        <div className="s-card">
                          <div className="s-rank">{hRank}</div>
                          <div className="s-name">{home_team}</div>
                        </div>
                        <div className="s-vs">VS</div>
                        <div className="s-card">
                          <div className="s-rank">{aRank}</div>
                          <div className="s-name">{away_team}</div>
                        </div>
                      </div>

                      <div className="standings-table-container">
                        {resolvedStandings.length === 0 ? <div className="no-data">League offline standings not available.</div> : (
                          resolvedStandings.map((group, gIdx) => (
                            <div key={gIdx} className="standings-group">
                              {group[0]?.group?.name && <div className="group-name">{group[0].group.name}</div>}
                              <table className="standings-table">
                                <thead>
                                  <tr>
                                    <th>#</th>
                                    <th>Team</th>
                                    <th style={{ textAlign: 'center' }}>P</th>
                                    <th style={{ textAlign: 'center' }}>W</th>
                                    <th style={{ textAlign: 'center' }}>L</th>
                                    <th style={{ textAlign: 'center' }}>%</th>
                                    <th style={{ textAlign: 'center' }}>Pts</th>
                                    <th>Form</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {group.map((st, i) => {
                                    const isTargetHome = bestHome === st
                                    const isTargetAway = bestAway === st
                                    return (
                                      <tr key={i} className={isTargetHome || isTargetAway ? 'highlight' : ''}>
                                        <td className="st-rank">{st.position}</td>
                                        <td className="st-team">
                                          {st.team.logo && <img src={st.team.logo} className="st-logo" alt="" style={{ width: 16, height: 16, marginRight: 6, verticalAlign: 'middle' }} />}
                                          {st.team.name}
                                        </td>
                                        <td className="st-val">{st.games.played}</td>
                                        <td className="st-val">{st.games.win.total}</td>
                                        <td className="st-val">{st.games.lose.total}</td>
                                        <td className="st-val">{st.games.win.percentage}</td>
                                        <td className="st-val st-pts">{st.points.for}-{st.points.against}</td>
                                        <td>
                                          <div className="st-form" style={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
                                            {(st.form || '').split('').map((f, fi) => (
                                              <div key={fi} className={`st-f fm-res ${f}`}>{f}</div>
                                            ))}
                                          </div>
                                        </td>
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  )
                })()}
              </div>
            )}

            {activeTab === 'probabilities' && (
              <div className="tab-probabilities">
                <div className="prob-grid">
                  <div className="prob-section full">
                    <div className="ps-title">Edge Analysis</div>
                    <div className="prob-outcome-row">
                      <div className="po-box">
                        <span className="po-val">{model_total.toFixed(1)}</span>
                        <span className="po-lbl">Model Projection ({selectedModel})</span>
                      </div>
                      <div className="po-box">
                        <span className="po-val">{market_total ? market_total.toFixed(1) : '—'}</span>
                        <span className="po-lbl">Market Line {bookmakerName ? `(${bookmakerName})` : ''}</span>
                      </div>
                      <div className="po-box">
                        <span className={`po-val ${edge > 0 ? 'better' : ''}`}>{fmt(edge, 1)}</span>
                        <span className="po-lbl">Normal Edge</span>
                      </div>
                    </div>

                    {hasBothModels && (
                      <div style={{
                        marginTop: '10px',
                        padding: '8px 12px',
                        background: 'rgba(255, 255, 255, 0.04)',
                        borderRadius: '6px',
                        border: '1px solid rgba(255, 255, 255, 0.08)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: '11px',
                        flexWrap: 'wrap',
                        gap: '8px'
                      }}>
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                          <span style={{ fontWeight: selectedModel === 'ADV' ? 800 : 500, color: selectedModel === 'ADV' ? '#38bdf8' : '#94a3b8' }}>
                            ADV: {advTotal.toFixed(1)} {recordAdvEdge != null ? `(${recordAdvEdge > 0 ? '+' : ''}${recordAdvEdge.toFixed(1)})` : ''} {selectedModel === 'ADV' ? '★ Selected' : ''}
                          </span>
                          <span style={{ color: '#475569' }}>|</span>
                          <span style={{ fontWeight: selectedModel === 'SRS' ? 800 : 500, color: selectedModel === 'SRS' ? '#38bdf8' : '#94a3b8' }}>
                            SRS: {srsTotal.toFixed(1)} {recordSrsEdge != null ? `(${recordSrsEdge > 0 ? '+' : ''}${recordSrsEdge.toFixed(1)})` : ''} {selectedModel === 'SRS' ? '★ Selected' : ''}
                          </span>
                        </div>
                        {model_agreement && (
                          <span style={{
                            padding: '2px 6px',
                            borderRadius: '4px',
                            fontWeight: 700,
                            fontSize: '10px',
                            background: model_agreement.startsWith('CONFIRMED') ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                            color: model_agreement.startsWith('CONFIRMED') ? '#10b981' : '#f59e0b',
                            border: `1px solid ${model_agreement.startsWith('CONFIRMED') ? 'rgba(16, 185, 129, 0.3)' : 'rgba(245, 158, 11, 0.3)'}`
                          }}>
                            {model_agreement.replace('_', ' ')} (Δ {model_divergence ?? Math.abs(advTotal - srsTotal).toFixed(1)} pts)
                          </span>
                        )}
                      </div>
                    )}

                    {isClash && (
                      <div style={{
                        marginTop: '16px',
                        padding: '12px 16px',
                        borderRadius: '8px',
                        background: isSharpOver
                          ? 'linear-gradient(135deg, rgba(234, 88, 12, 0.15) 0%, rgba(15, 23, 42, 0.7) 100%)'
                          : 'linear-gradient(135deg, rgba(234, 179, 8, 0.15) 0%, rgba(15, 23, 42, 0.7) 100%)',
                        borderLeft: `4px solid ${isSharpOver ? '#ea580c' : '#eab308'}`,
                        borderTop: '1px solid rgba(255,255,255,0.08)',
                        borderRight: '1px solid rgba(255,255,255,0.08)',
                        borderBottom: '1px solid rgba(255,255,255,0.08)',
                        color: '#f8fafc',
                        fontSize: '11.5px',
                        lineHeight: '1.5',
                        textAlign: 'left'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', fontWeight: 800, color: isSharpOver ? '#fb923c' : '#facc15', letterSpacing: '0.04em', fontSize: '12px' }}>
                            <span style={{ marginRight: 6, fontSize: '13px' }}>
                              {isSharpOver ? '⚡' : '⚠️'}
                            </span>
                            {isSharpOver ? 'CLASH OF THE INEFFICIENT (SHARP OVER)' : 'CLASH OF THE INEFFICIENT'}
                          </div>
                          <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            background: 'rgba(34, 197, 94, 0.16)',
                            border: '1px solid rgba(34, 197, 94, 0.4)',
                            color: '#4ade80',
                            fontWeight: 800,
                            fontSize: '10.5px',
                            padding: '2px 8px',
                            borderRadius: '999px',
                            letterSpacing: '0.03em'
                          }}>
                            <span>🔻</span>
                            <span>SIGNAL: BET UNDER ({clashUnderPct}% HIT)</span>
                          </div>
                        </div>

                        {/* Audit Stat Cards */}
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))',
                          gap: '8px',
                          margin: '8px 0 10px 0',
                          padding: '8px 10px',
                          background: 'rgba(0,0,0,0.25)',
                          borderRadius: '6px',
                          border: '1px solid rgba(255,255,255,0.05)'
                        }}>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Audit Sample</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#f1f5f9' }}>{clashSample} Graded</div>
                          </div>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Historical Under</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#4ade80' }}>
                              {clashUnderPct}% Under
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Avg Score Delta</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#38bdf8' }}>{clashDelta > 0 ? `+${clashDelta}` : clashDelta} pts</div>
                          </div>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Model Bias</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#f59e0b' }}>Overshoots Total</div>
                          </div>
                        </div>

                        {isSharpOver ? (
                          <div style={{ color: '#cbd5e1', fontSize: '11px', lineHeight: '1.45' }}>
                            Both teams feature inefficient offenses paired with weak defenses, causing the mathematical raw projection (<b>{model_total.toFixed(1)}</b>) to artificially inflate. While traditionally perceived as a high-scoring environment, our {clashSample}-game empirical audit confirms that <b>{clashUnderPct}% of games stay UNDER model projection</b> (average shortfall of {clashDelta} pts). <b>Strong statistical edge is to FADE the total / BET UNDER</b>.
                          </div>
                        ) : (
                          <div style={{ color: '#cbd5e1', fontSize: '11px', lineHeight: '1.45' }}>
                            Both teams operate with below-average offensive ratings and weak defenses. Despite permeable defenses on both sides, low-efficiency offenses fail to capitalize, systematically producing a slow-paced, low-efficiency brick-fest. In our {clashSample}-game audit, <b>{clashUnderPct}% finished UNDER model projection</b> with an average drop of {clashDelta} pts. <b>Expect an inefficient matchup — lean UNDER</b>.
                          </div>
                        )}
                      </div>
                    )}

                    {isShootout && (
                      <div style={{
                        marginTop: '16px',
                        padding: '12px 16px',
                        borderRadius: '8px',
                        background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.18) 0%, rgba(15, 23, 42, 0.7) 100%)',
                        borderLeft: '4px solid #ef4444',
                        borderTop: '1px solid rgba(255,255,255,0.08)',
                        borderRight: '1px solid rgba(255,255,255,0.08)',
                        borderBottom: '1px solid rgba(255,255,255,0.08)',
                        color: '#f8fafc',
                        fontSize: '11.5px',
                        lineHeight: '1.5',
                        textAlign: 'left'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', fontWeight: 800, color: '#f87171', letterSpacing: '0.04em', fontSize: '12px' }}>
                            <span style={{ marginRight: 6, fontSize: '13px' }}>🔥</span>
                            {isSharpShootout ? 'SHOOTOUT (HIGH CONVICTION / GLASS CANNONS)' : 'SHOOTOUT (GLASS CANNONS)'}
                          </div>
                          <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            background: 'rgba(239, 68, 68, 0.2)',
                            border: '1px solid rgba(239, 68, 68, 0.5)',
                            color: '#fca5a5',
                            fontWeight: 800,
                            fontSize: '10.5px',
                            padding: '2px 8px',
                            borderRadius: '999px',
                            letterSpacing: '0.03em'
                          }}>
                            <span>🔺</span>
                            <span>SIGNAL: BET OVER ({shootoutMktPct}% OVER MKT)</span>
                          </div>
                        </div>

                        {/* Audit Stat Cards */}
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))',
                          gap: '8px',
                          margin: '8px 0 10px 0',
                          padding: '8px 10px',
                          background: 'rgba(0,0,0,0.25)',
                          borderRadius: '6px',
                          border: '1px solid rgba(255,255,255,0.05)'
                        }}>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Audit Sample</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#f1f5f9' }}>{shootoutSample} Graded</div>
                          </div>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Market Line Beat</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#f87171' }}>{shootoutMktPct}% Over</div>
                          </div>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Avg Market Delta</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#fb923c' }}>+{shootoutMktDelta} pts</div>
                          </div>
                          <div>
                            <div style={{ fontSize: '9px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>Vs Market Line</div>
                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#38bdf8' }}>{shootoutMktPct}% Over</div>
                          </div>
                        </div>

                        <div style={{ color: '#cbd5e1', fontSize: '11px', lineHeight: '1.45' }}>
                          Both teams feature high-powered offenses operating against porous defenses (Glass Cannons). While the broader basketball database trends 56.9% Under, this specific profile consistently breaks out into rapid pace and high offensive efficiency. In our {shootoutSample}-game empirical audit, <b>{shootoutMktPct}% cleared the bookmaker market line</b> with an average beat of <b>+{shootoutMktDelta} pts</b>. Strong statistical edge is to <b>lean OVER</b>.
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="prob-section">
                    <div className="ps-title">{mc_sim ? 'Match Winner (Student-t MC)' : 'Match Winner (Normal CDF)'}</div>
                    <ProbabilityItem label={`${home_team} Win`} value={mc_sim?.win_home_pct ?? probs_1x2?.home ?? 0} color="home" />
                    <ProbabilityItem label={`${away_team} Win`} value={mc_sim?.win_away_pct ?? probs_1x2?.away ?? 0} color="away" />
                    <div style={{ marginTop: 12, fontSize: 10, color: '#94a3b8', fontStyle: 'italic' }}>
                      {mc_sim
                        ? `* ${mc_sim.n_sims.toLocaleString()} Correlated Sims · OT Risk: ${mc_sim.ot_pct}% · Normal CDF: ${probs_1x2?.home ?? '—'}%`
                        : '* Calculated Match Projections'}
                    </div>
                  </div>

                  {mc_sim && (
                    <div className="prob-section full">
                      <div className="ps-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <span>Correlated Half, Team Total &amp; Tail Simulations</span>
                        <span style={{ fontSize: '10px', color: '#38bdf8', fontWeight: 600 }}>
                          P10–P90 Range: {mc_sim.ft_p10} – {mc_sim.ft_p90} pts{mc_sim.market_over_pct != null ? ` · Mkt Over ${mc_sim.market_over_pct}% / Under ${mc_sim.market_under_pct}%` : ''}
                        </span>
                      </div>

                      {mc_sim.mc_xpts_h != null && (() => {
                        const inp = mc_sim.inputs || {}
                        const src = inp.anchor_source
                        const srcLabel = src === 'indep_boxscore_bindex'
                          ? 'Indep Boxscore + B-Index'
                          : src === 'indep_gamelog_srs'
                            ? 'Indep GameLog SoS'
                            : 'ADV/SRS Fallback'
                        const srcColor = src === 'adv_srs_fallback' ? '#94a3b8' : '#10b981'
                        const mcTot = mc_sim.mc_total ?? (Number(mc_sim.mc_xpts_h) + Number(mc_sim.mc_xpts_a)).toFixed(1)
                        const mcSpr = Number(mc_sim.mc_spread ?? (mc_sim.mc_xpts_h - mc_sim.mc_xpts_a))
                        const sprTxt = `${mcSpr >= 0 ? home_team : away_team} -${Math.abs(mcSpr).toFixed(1)}`
                        const varParts = []
                        if (inp.bindex_tov_pct != null) varParts.push(`TOV ${inp.bindex_tov_pct}%`)
                        if (inp.bindex_pace != null) varParts.push(`Pace ${inp.bindex_pace}`)
                        if (inp.bindex_3p_rate != null) varParts.push(`3PR ${inp.bindex_3p_rate}%`)
                        if (inp.bindex_vol != null) varParts.push(`Vol ${inp.bindex_vol}`)
                        if (inp.bindex_sdi_pct != null) varParts.push(`SDI ${inp.bindex_sdi_pct}%`)
                        if (inp.margin_vol_mult != null && inp.margin_vol_mult !== 1) varParts.push(`σm ${inp.margin_vol_mult}×`)
                        if (inp.total_vol_mult != null && inp.total_vol_mult !== 1) varParts.push(`σt ${inp.total_vol_mult}×`)
                        return (
                          <div style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 8,
                            padding: '6px 10px',
                            marginBottom: 10,
                            borderRadius: 6,
                            background: 'rgba(15, 23, 42, 0.55)',
                            border: '1px solid rgba(56, 189, 248, 0.2)',
                            fontSize: 10.5,
                          }}>
                            <span style={{ color: '#e2e8f0', fontWeight: 700 }}>
                              <span style={{ color: srcColor, marginRight: 6 }}>● {srcLabel}</span>
                              MC Proj: <b>{mc_sim.mc_xpts_h} – {mc_sim.mc_xpts_a}</b> (Tot <b>{mcTot}</b> · {sprTxt})
                            </span>
                            {varParts.length > 0 && (
                              <span style={{ color: '#94a3b8', fontFamily: 'var(--font-mono, monospace)' }}>
                                B-Index: {varParts.join(' · ')}
                              </span>
                            )}
                          </div>
                        )
                      })()}

                      <div className="prob-outcome-row" style={{ marginBottom: 10 }}>
                        <div className="po-box">
                          <span className="po-val" style={{ color: '#38bdf8' }}>{mc_sim.h1_exp_total}</span>
                          <span className="po-lbl">1H Exp Total ({mc_sim.h1_exp_h}–{mc_sim.h1_exp_a} · {mc_sim.h1_share_pct}% Share)</span>
                          <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                            1H O/U {mc_sim.h1_ref_line}: Over {mc_sim.h1_over_pct}%{mc_sim.q1_exp_total != null ? ` · Q1 Exp: ${mc_sim.q1_exp_total}` : ''}
                          </div>
                        </div>

                        <div className="po-box">
                          <span className="po-val" style={{ color: '#10b981' }}>
                            {mc_sim.ht_ft_double?.home_ht_ft_pct}% / {mc_sim.ht_ft_double?.away_ht_ft_pct}%
                          </span>
                          <span className="po-lbl">HT/FT Double (Home / Away · Comeback {mc_sim.ht_ft_double?.comeback_pct}%)</span>
                          <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                            Win Both Halves: Home {mc_sim.win_both_halves?.home_pct}% · Away {mc_sim.win_both_halves?.away_pct}%
                          </div>
                        </div>

                        <div className="po-box">
                          <span className="po-val" style={{ color: '#c084fc' }}>
                            {mc_sim.team_totals?.both_over_pct}% / {mc_sim.team_totals?.both_under_pct}%
                          </span>
                          <span className="po-lbl">Correlated Both Over / Both Under (vs xPts)</span>
                          <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                            Home {mc_sim.team_totals?.home_line} ({mc_sim.team_totals?.home_over_pct}% O) · Away {mc_sim.team_totals?.away_line} ({mc_sim.team_totals?.away_over_pct}% O)
                          </div>
                        </div>
                      </div>

                      {mc_sim.alt_totals?.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 10 }}>
                          <span style={{ color: '#94a3b8', fontWeight: 700, marginRight: 4 }}>ALT LINES O/U:</span>
                          {mc_sim.alt_totals.map(a => (
                            <span
                              key={a.line}
                              style={{
                                padding: '3px 8px',
                                borderRadius: 4,
                                background: 'rgba(148,163,184,0.1)',
                                border: '1px solid rgba(148,163,184,0.18)',
                                color: '#e2e8f0',
                                fontFamily: 'var(--font-mono, monospace)',
                              }}
                            >
                              <b>{a.line}</b>: O {a.over_pct}% / U {a.under_pct}%
                            </span>
                          ))}
                        </div>
                      )}

                      {mc_sim.quarters && (
                        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.14)' }}>
                          <div className="prob-outcome-row" style={{ marginBottom: 8 }}>
                            <div className="po-box">
                              <span className="po-val" style={{ color: '#f59e0b' }}>{mc_sim.quarters.max_q_exp}</span>
                              <span className="po-lbl">Highest Scoring Quarter (P10–P90: {mc_sim.quarters.max_q_p10_p90?.[0]}–{mc_sim.quarters.max_q_p10_p90?.[1]})</span>
                              <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                {mc_sim.quarters.max_q_ou?.map(q => `${q.line}: O ${q.over_pct}% / U ${q.under_pct}%`).join(' · ')}
                              </div>
                            </div>

                            <div className="po-box">
                              <span className="po-val" style={{ color: '#38bdf8' }}>{mc_sim.quarters.min_q_exp}</span>
                              <span className="po-lbl">Lowest Scoring Quarter (P10–P90: {mc_sim.quarters.min_q_p10_p90?.[0]}–{mc_sim.quarters.min_q_p10_p90?.[1]})</span>
                              <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                {mc_sim.quarters.min_q_ou?.map(q => `${q.line}: O ${q.over_pct}% / U ${q.under_pct}%`).join(' · ')}
                              </div>
                            </div>

                            <div className="po-box">
                              <span className="po-val" style={{ color: '#10b981' }}>
                                {mc_sim.quarters.win_all_4q_home_pct}% / {mc_sim.quarters.win_all_4q_away_pct}%
                              </span>
                              <span className="po-lbl">Win All 4 Quarters (Home / Away Sweep)</span>
                              <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                Q1–Q4 Exp: {mc_sim.quarters.q_exp?.join(' · ')} · Q1 {mc_sim.quarters.q1_line} ({mc_sim.quarters.q1_over_pct}% O)
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {mc_sim.margins && (() => {
                        const mg = mc_sim.margins
                        const favName = mg.fav_side === 'away' ? away_team : home_team
                        const dogName = mg.fav_side === 'away' ? home_team : away_team
                        const fmtLine = (v) => (v > 0 ? `+${v}` : `${v}`)
                        const bands = mg.winning_margin_bands || {}
                        return (
                          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.14)' }}>
                            <div className="prob-outcome-row" style={{ marginBottom: 8 }}>
                              <div className="po-box">
                                <span className="po-val" style={{ color: '#f43f5e' }}>
                                  {mg.fav_exp_margin >= 0 ? `+${mg.fav_exp_margin}` : mg.fav_exp_margin}
                                </span>
                                <span className="po-lbl">
                                  Expected Margin ({favName} · P10–P90: {fmtLine(mg.fav_p10_p90?.[0])} to {fmtLine(mg.fav_p10_p90?.[1])})
                                </span>
                                <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                  Avg Win Margin: {home_team} {mg.home_win_avg_margin ?? '—'} · {away_team} {mg.away_win_avg_margin ?? '—'}
                                </div>
                              </div>

                              <div className="po-box">
                                <span className="po-val" style={{ color: '#a78bfa' }}>
                                  {mg.abs_p10_p90?.[0]} – {mg.abs_p10_p90?.[1]} pts
                                </span>
                                <span className="po-lbl">Lowest–Highest Margin Range (|H−A| P10–P90 · Avg {mg.abs_exp})</span>
                                <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                  {Object.entries(bands).map(([k, v]) => `${k}: ${v}%`).join(' · ')}
                                </div>
                              </div>
                            </div>

                            {mg.alt_spreads?.length > 0 && (
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 10 }}>
                                <span style={{ color: '#94a3b8', fontWeight: 700, marginRight: 4 }}>ALT HANDICAPS ({favName}):</span>
                                {mg.alt_spreads.map(s => (
                                  <span
                                    key={s.fav_line}
                                    style={{
                                      padding: '3px 8px',
                                      borderRadius: 4,
                                      background: 'rgba(148,163,184,0.1)',
                                      border: '1px solid rgba(148,163,184,0.18)',
                                      color: '#e2e8f0',
                                      fontFamily: 'var(--font-mono, monospace)',
                                    }}
                                    title={`${favName} ${fmtLine(s.fav_line)}: ${s.fav_cover_pct}% | ${dogName} ${fmtLine(s.dog_line)}: ${s.dog_cover_pct}%`}
                                  >
                                    <b>{fmtLine(s.fav_line)}</b>: {s.fav_cover_pct}% / Dog {fmtLine(s.dog_line)}: {s.dog_cover_pct}%
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })()}

                      {(() => {
                        const hev = primary?.handicap_ev || consolidatedGame?.handicap_ev
                        if (!hev) return null
                        const hEvEval = evalHandicapEv(primary?.handicap_ev ? primary : consolidatedGame)
                        const bp = hEvEval.bestPlay || hev.best_play
                        const fmtS = (v) => (v == null ? '—' : (Number(v) > 0 ? `+${Number(v).toFixed(1)}` : `${Number(v).toFixed(1)}`))
                        const fmtEv = (v) => (v == null ? '—' : `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)}%`)
                        const mainLn = Number(hev.main_spread)
                        const mktFavLabel = mainLn < 0
                          ? `${home_team} ${fmtS(mainLn)}`
                          : mainLn > 0
                            ? `${away_team} ${fmtS(-mainLn)}`
                            : 'PK (0.0)'
                        const mcSpr = hev.mc_spread != null ? Number(hev.mc_spread) : null
                        const mcFavLabel = mcSpr == null
                          ? '—'
                          : mcSpr >= 0
                            ? `${home_team} -${Math.abs(mcSpr).toFixed(1)}`
                            : `${away_team} -${Math.abs(mcSpr).toFixed(1)}`
                        const hasPlay = Boolean(hEvEval.match && bp)
                        const tagColor = !hasPlay ? '#94a3b8' : bp.tag === 'SWEET_SPOT' ? '#10b981' : bp.tag === 'CONVERGENT' ? '#10b981' : '#38bdf8'
                        const offers = hev.offers || []
                        const mainIdx = offers.reduce((bi, o, idx) => (Math.abs(o.line - mainLn) < Math.abs((offers[bi]?.line ?? 999) - mainLn) ? idx : bi), 0)
                        const lo = Math.max(0, Math.min(mainIdx - 2, offers.length - 5))
                        const ladder = offers.slice(lo, lo + 5)

                        return (
                          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.18)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                              <span style={{ fontSize: 10.5, fontWeight: 800, color: '#e2e8f0', letterSpacing: '0.03em' }}>
                                ⚖️ LIVE HANDICAP &amp; SPREAD EV SCANNER
                                <span style={{ fontWeight: 500, color: '#94a3b8', marginLeft: 6 }}>
                                  ({hev.spread_bookmaker || 'Consensus'} · ML {hev.ml_home ?? '—'} / {hev.ml_away ?? '—'})
                                </span>
                              </span>
                              {hev.consensus_warning && (
                                <span style={{
                                  fontSize: 9.5,
                                  fontWeight: 800,
                                  padding: '2px 6px',
                                  borderRadius: 4,
                                  background: 'rgba(239, 68, 68, 0.16)',
                                  color: '#f87171',
                                  border: '1px solid rgba(239, 68, 68, 0.35)',
                                }}>
                                  ⚠ Gap {fmtS(hev.spread_gap)} pts — check injuries/cup
                                </span>
                              )}
                            </div>

                            <div className="prob-outcome-row" style={{ marginBottom: 8 }}>
                              <div className="po-box">
                                <span className="po-val" style={{ color: '#e2e8f0', fontSize: 14 }}>{mktFavLabel}</span>
                                <span className="po-lbl">
                                  Market Spread ({hev.main_home_odd ?? '—'} / {hev.main_away_odd ?? '—'})
                                </span>
                                <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                  MC Spread: {mcFavLabel}{hev.spread_gap != null ? ` · Gap ${fmtS(hev.spread_gap)} pts` : ''}
                                </div>
                              </div>

                              <div className="po-box">
                                <span className="po-val" style={{ color: tagColor, fontSize: 14 }}>
                                  {hasPlay ? `${bp.label} @${bp.odd}` : 'PASS'}
                                </span>
                                <span className="po-lbl">
                                  {hasPlay
                                    ? `${bp.tag} (4%–7% EV_mkt) · ${bp.book} (${bp.book_count} bks${bp.pin_odd ? ` · Pin ${bp.pin_odd}` : bp.median_odd ? ` · Med ${bp.median_odd}` : ''})`
                                    : (hev.consensus_warning ? 'PASS (Suppressed: Spread gap ≥ 8 pts)' : 'No clean 4%–7% EV_mkt play (excl. NCAA / Near-Main)')}
                                </span>
                                {hasPlay && (
                                  <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: 3 }}>
                                    EV_mkt {fmtEv(bp.ev_mkt_pct)} ({bp.prob_mkt_pct}%) · EV_ind {fmtEv(bp.ev_ind_pct)} ({bp.prob_ind_pct ?? '—'}%)
                                  </div>
                                )}
                              </div>
                            </div>

                            {ladder.length > 0 && (
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 10 }}>
                                <span style={{ color: '#94a3b8', fontWeight: 700, marginRight: 4 }}>CLEAN LADDER:</span>
                                {ladder.map(o => (
                                  <span
                                    key={o.line}
                                    style={{
                                      padding: '3px 8px',
                                      borderRadius: 4,
                                      background: o.is_main ? 'rgba(56,189,248,0.14)' : 'rgba(148,163,184,0.1)',
                                      border: `1px solid ${o.is_main ? 'rgba(56,189,248,0.4)' : 'rgba(148,163,184,0.18)'}`,
                                      color: '#e2e8f0',
                                      fontFamily: 'var(--font-mono, monospace)',
                                    }}
                                    title={`${o.book_count} books · Home ${fmtS(o.line)} @${o.home_odd} (${o.home_book}${o.pin_home_odd ? `, Pin ${o.pin_home_odd}` : ''}) · Away ${fmtS(o.away_line)} @${o.away_odd} (${o.away_book}${o.pin_away_odd ? `, Pin ${o.pin_away_odd}` : ''})${(o.home_stale_filtered || o.away_stale_filtered) ? ' · stale outlier removed' : ''}`}
                                  >
                                    <b>{fmtS(o.line)}</b>: H@{o.home_odd} ({fmtEv(o.home_ev_ind)}) / A@{o.away_odd} ({fmtEv(o.away_ev_ind)})
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </div>
                  )}

                  <div className="prob-section full">
                    <div className="ps-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Star Dependency Index (SDI)</span>
                      <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 500 }}>Roster Scoring Concentration</span>
                    </div>
                    {(() => {
                      const getRiskColor = (risk) => {
                        if (risk === 'RED' || risk === 'HIGH') return '#ef4444'
                        if (risk === 'AMBER' || risk === 'MODERATE') return '#eab308'
                        return '#22c55e'
                      }
                      const formatPlayer = (sdi) => {
                        if (!sdi?.top_players?.[0]) return null
                        const p = sdi.top_players[0]
                        if (p.ppg != null) return `${p.name} (${p.ppg} PPG)`
                        if (p.times_top2 != null) return `${p.name} (${p.times_top2}x top scorer)`
                        return p.name
                      }
                      const hPlayer = formatPlayer(sdiH)
                      const aPlayer = formatPlayer(sdiA)

                      return (
                        <>
                          <div className="prob-outcome-row">
                            <div className="po-box">
                              <span className="po-val" style={{ color: sdiH ? getRiskColor(sdiH.risk) : '#94a3b8' }}>
                                {sdiH ? `${sdiH.avg_sdi}%` : '—'}
                              </span>
                              <span className="po-lbl">{home_team} {sdiH ? `(${sdiH.risk_label || 'BALANCED'})` : '(Pending boxscores)'}</span>
                              {hPlayer && (
                                <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '4px', fontStyle: 'italic' }}>
                                  ⭐ {hPlayer}
                                </div>
                              )}
                            </div>
                            <div className="po-box">
                              <span className="po-val" style={{ color: sdiA ? getRiskColor(sdiA.risk) : '#94a3b8' }}>
                                {sdiA ? `${sdiA.avg_sdi}%` : '—'}
                              </span>
                              <span className="po-lbl">{away_team} {sdiA ? `(${sdiA.risk_label || 'BALANCED'})` : '(Pending boxscores)'}</span>
                              {aPlayer && (
                                <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '4px', fontStyle: 'italic' }}>
                                  ⭐ {aPlayer}
                                </div>
                              )}
                            </div>
                          </div>
                          <div style={{ marginTop: 8, fontSize: 10, color: '#94a3b8', fontStyle: 'italic' }}>
                            * % of team scoring concentrated in top 2 players. &gt;=55% indicates high single-player volatility.
                          </div>
                        </>
                      )
                    })()}
                  </div>

                  {!mc_sim && (
                    <div className="prob-section">
                      <div className="ps-title">Expected Points Ratio</div>
                      {(() => {
                        const totalX = (xpts_h || 0) + (xpts_a || 0)
                        const hp = totalX > 0 ? (xpts_h / totalX) * 100 : 0
                        const ap = totalX > 0 ? (xpts_a / totalX) * 100 : 0
                        return (
                          <>
                            <ProbabilityItem label={`${home_team} xPts / ${xpts_h.toFixed(1)}`} value={hp} color="goals" />
                            <ProbabilityItem label={`${away_team} xPts / ${xpts_a.toFixed(1)}`} value={ap} color="goals" />
                            <div style={{ marginTop: 12, fontSize: 10, color: '#94a3b8', fontStyle: 'italic' }}>
                              * Offensive &amp; Defensive Matrix
                            </div>
                          </>
                        )
                      })()}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {isGraded && (
            <div className="graded-footer" style={{ padding: '8px 12px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'flex', gap: '16px', fontSize: 11, color: '#475569' }}>
              <span><b>RESULT:</b> {finalHomeScore}-{finalAwayScore} {finalResult} {isWin ? '✅' : '❌'}</span>
              {accuracy_tier && <span><b>ACCURACY:</b> {accuracy_tier}</span>}
              {total_delta != null && <span><b>DELTA:</b> {total_delta.toFixed(1)} pts</span>}
            </div>
          )}
        </div>
      )}
    </>
  )
}

function StatRow({ label, home, away, highlight, homeColor, awayColor, title }) {
  const hVal = parseFloat(home)
  const aVal = parseFloat(away)
  let hCls = 'sr-val', aCls = 'sr-val'
  if (!isNaN(hVal) && !isNaN(aVal)) {
    if (highlight === 'high') {
      if (hVal > aVal) hCls += ' better'
      else if (aVal > hVal) aCls += ' better'
    } else if (highlight === 'low') {
      if (hVal < aVal) hCls += ' better'
      else if (aVal < hVal) aCls += ' better'
    }
  }
  return (
    <div className="stat-row" title={title}>
      <div className={hCls} style={homeColor ? { color: homeColor } : {}}>{home ?? '-'}</div>
      <div className="sr-label">{label}</div>
      <div className={aCls} style={{ textAlign: 'right', ...(awayColor ? { color: awayColor } : {}) }}>{away ?? '-'}</div>
    </div>
  )
}

function RecentFormColumn({ teamName, fixtures }) {
  if (!fixtures || fixtures.length === 0) return <div className="form-column"><div className="no-data">No recent form.</div></div>
  return (
    <div className="form-column">
      <div style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', marginBottom: 6, textTransform: 'uppercase' }}>{teamName}</div>
      {fixtures.map((f, i) => {
        const isHome = f.teams.home.name === teamName
        const opp = isHome ? f.teams.away.name : f.teams.home.name
        const res = f.teams.home.winner === null ? 'D' : (isHome ? (f.teams.home.winner ? 'W' : 'L') : (f.teams.away.winner ? 'W' : 'L'))
        return (
          <div key={i} className="form-match">
            <div className={`fm-res ${res}`}>{res}</div>
            <div className="fm-opp" title={opp}>{opp}</div>
            <div className="fm-score">{f.scores.home.total}-{f.scores.away.total}</div>
          </div>
        )
      })}
    </div>
  )
}

function ProbabilityItem({ label, value, color }) {
  const val = parseFloat(value) || 0
  return (
    <div className="prob-item">
      <div className="pi-label-row">
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>{label}</span>
        <span style={{ flexShrink: 0 }}>{fmt(val, 1)}%</span>
      </div>
      <div className="pi-bar-bg">
        <div className={`pi-bar-fill ${color}`} style={{ width: `${Math.min(100, Math.max(0, val))}%` }}></div>
      </div>
    </div>
  )
}

function ShootingDonut({ pct, made, att, color }) {
  const val = Math.min(100, Math.max(0, Number(pct) || 0))
  const r = 25
  const c = 2 * Math.PI * r
  const offset = c - (val / 100) * c
  return (
    <div className="bs-donut-wrap">
      <div className="bs-donut-svg-box">
        <svg viewBox="0 0 64 64" className="bs-donut-svg">
          <circle cx="32" cy="32" r={r} className="bs-donut-track" />
          <circle
            cx="32"
            cy="32"
            r={r}
            className="bs-donut-arc"
            style={{ stroke: color, strokeDasharray: c, strokeDashoffset: offset }}
          />
        </svg>
        <div className="bs-donut-pct">{val.toFixed(1)}%</div>
      </div>
      {made != null && att != null && (
        <div className="bs-donut-sub">{made}/{att}</div>
      )}
    </div>
  )
}

function SplitBarRow({ label, homeLabel, awayLabel, homeSub, awaySub, homeRatio = 0, awayRatio = 0 }) {
  const hW = `${Math.min(100, Math.max(0, homeRatio * 100)).toFixed(1)}%`
  const aW = `${Math.min(100, Math.max(0, awayRatio * 100)).toFixed(1)}%`
  return (
    <div className="bs-split-row">
      <div className="bs-split-top">
        <span className="bs-split-val bs-home-val">{homeLabel}</span>
        <span className="bs-split-label">{label}</span>
        <span className="bs-split-val bs-away-val">{awayLabel}</span>
      </div>
      <div className="bs-split-tracks">
        <div className="bs-track bs-track-left">
          <div className="bs-fill bs-fill-home" style={{ width: hW }} />
        </div>
        <div className="bs-track bs-track-right">
          <div className="bs-fill bs-fill-away" style={{ width: aW }} />
        </div>
      </div>
      {(homeSub || awaySub) && (
        <div className="bs-split-subs">
          <span>{homeSub || ''}</span>
          <span>{awaySub || ''}</span>
        </div>
      )}
    </div>
  )
}
