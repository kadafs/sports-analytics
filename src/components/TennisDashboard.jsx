import { useState, useEffect, useMemo } from 'react'
import { fetchSportRankings, fetchSportDaily } from '../api'
import {
  evaluateTennisMatchup,
  parseOddsToDecimal,
  decimalToAmerican,
  calcTennisEv,
  lookupOuProb,
  lookupHcpProb,
  pickBalancedOu,
  pickBalancedHcp,
  BO3_GAME_LINES,
  BO5_GAME_LINES,
  S1_GAME_LINES,
  GAME_HCP_SPREADS_BO3,
  GAME_HCP_SPREADS_BO5,
  PLAYER_GAMES_LINES,
} from '../tennisEngine'

const DEFAULT_ASC_COLS = new Set(['overall_rank', 'tour_rank', 'rank_official'])

const TOUR_TABS = [
  { id: 'ALL', label: 'All Tours' },
  { id: 'ATP', label: 'ATP' },
  { id: 'WTA', label: 'WTA' },
  { id: 'CHALLENGER', label: 'Challengers' },
]

const SURFACE_TABS = [
  { id: 'ALL', label: 'All Surfaces' },
  { id: 'Hard', label: 'Hard' },
  { id: 'Clay', label: 'Clay' },
  { id: 'Grass', label: 'Grass' },
]

const BOARD_MARKET_FILTERS = [
  ['tot215', 'Total Games 21.5 >=60%', 'Bo3 Total Games O/U 21.5 >= 60% conviction (OOS: 64.3% @ >=60%, 69.9% @ >=65%)'],
  ['tb_yes', 'Tiebreak >=55%', 'Match Tiebreak Played Yes/No >= 55% (OOS: 68.9% @ >=55%, 74.5% @ >=65%)'],
  ['dog_p35', 'Dog +3.5 Games >=55%', 'Underdog +3.5 Game Handicap >= 55% (OOS: 61.9% @ >=55%, 64.1% @ >=60%)'],
  ['fav_20', '-1.5 Sets >=55%', 'Straight Sets (2-0) Favorite Set Handicap >= 55% (OOS: 63.6% @ >=55%, 71.1% @ >=65%)'],
  ['s1m', '1st Set/Match >=60%', 'Set 1 & Match Winner Double (H/H or A/A) >= 60% (OOS: 67.9% @ >=60%, 74.6% @ >=70%)'],
  ['s1_95', 'Set 1 O/U 9.5 >=58%', '1st Set Total Games O/U 9.5 >= 58% (OOS: 58.7% @ >=55%, 62.1% @ >=60%)'],
]

function fmtNum(v, d = 1, suffix = '') {
  if (v == null || Number.isNaN(Number(v))) return '—'
  return `${Number(v).toFixed(d)}${suffix}`
}

function formatUtcShort(isoStr) {
  if (!isoStr) return ''
  const ms = Date.parse(isoStr)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function matchesTour(itemTour, tourFilter) {
  if (tourFilter === 'ALL') return true
  if (tourFilter === 'ATP') return itemTour === 'ATP'
  if (tourFilter === 'WTA') return itemTour === 'WTA'
  if (tourFilter === 'CHALLENGER') return itemTour === 'CHALLENGER'
  return true
}

function buildFallbackPlayer(tour, playerCode, playerName, prof) {
  return {
    tour: tour === 'WTA' ? 'WTA' : 'ATP',
    player: playerCode,
    player_name: playerName || playerCode,
    overall_rank: null,
    tour_rank: null,
    rank_official: prof?.rank_official ?? null,
    matches_played: prof?.matches_played ?? 0,
    t_index: prof?.t_index ?? 1500.0,
    elo: prof?.elo ?? 1500.0,
    elo_hard: prof?.surface_elo ?? prof?.elo ?? 1500.0,
    elo_clay: prof?.surface_elo ?? prof?.elo ?? 1500.0,
    elo_grass: prof?.surface_elo ?? prof?.elo ?? 1500.0,
    win_pct: prof?.win_pct ?? 50.0,
    hold_pct: prof?.hold_pct ?? (tour === 'WTA' ? 64.8 : 79.9),
    break_pct: prof?.break_pct ?? (tour === 'WTA' ? 35.2 : 20.1),
    spw: prof?.spw ?? (tour === 'WTA' ? 57.7 : 64.7),
    rpw: prof?.rpw ?? (tour === 'WTA' ? 42.3 : 35.3),
    ace_rate: prof?.ace_rate ?? (tour === 'WTA' ? 4.2 : 8.5),
    game_margin_per_set: prof?.game_margin_per_set ?? 0.0,
    game_margin_recent: prof?.game_margin_recent ?? 0.0,
    tb_per_set: prof?.tb_per_set ?? 15.0,
    s1_win_pct: prof?.s1_win_pct ?? 50.0,
    ridge_net: null,
  }
}

export default function TennisDashboard() {
  const [rankingsPayload, setRankingsPayload] = useState(null)
  const [dailyPayload, setDailyPayload] = useState(null)
  const [loading, setLoading] = useState(true)

  const [subTab, setSubTab] = useState('boards')
  const [tourFilter, setTourFilter] = useState('ALL')
  const [surfaceFilter, setSurfaceFilter] = useState('ALL')
  const [boardSource, setBoardSource] = useState('upcoming')
  const [dateFilter, setDateFilter] = useState('all')
  const [strongOnly, setStrongOnly] = useState(false)
  const [boardFilter, setBoardFilter] = useState('all')

  const [search, setSearch] = useState('')
  const [minMatches, setMinMatches] = useState(12)
  const [sortCol, setSortCol] = useState('t_index')
  const [sortDir, setSortDir] = useState('desc')

  // Interactive Calculator State
  const [calcTour, setCalcTour] = useState('ATP')
  const [calcSurface, setCalcSurface] = useState('Hard')
  const [calcIndoor, setCalcIndoor] = useState(false)
  const [calcBestOf, setCalcBestOf] = useState(3)
  const [homeKey, setHomeKey] = useState('')
  const [awayKey, setAwayKey] = useState('')
  const [homeB2b, setHomeB2b] = useState(false)
  const [awayB2b, setAwayB2b] = useState(false)

  // Sportsbook odds inputs
  const [oddsMlHome, setOddsMlHome] = useState('')
  const [oddsMlAway, setOddsMlAway] = useState('')
  const [setHcpLine, setSetHcpLine] = useState('-1.5')
  const [oddsSetHcpHome, setOddsSetHcpHome] = useState('')
  const [oddsSetHcpAway, setOddsSetHcpAway] = useState('')
  const [totGamesLine, setTotGamesLine] = useState('21.5')
  const [oddsTotOver, setOddsTotOver] = useState('')
  const [oddsTotUnder, setOddsTotUnder] = useState('')
  const [gHcpLine, setGHcpLine] = useState('-2.5')
  const [oddsGHcpHome, setOddsGHcpHome] = useState('')
  const [oddsGHcpAway, setOddsGHcpAway] = useState('')
  const [homePGamesLine, setHomePGamesLine] = useState('12.5')
  const [oddsHomePGOver, setOddsHomePGOver] = useState('')
  const [oddsHomePGUnder, setOddsHomePGUnder] = useState('')
  const [awayPGamesLine, setAwayPGamesLine] = useState('10.5')
  const [oddsAwayPGOver, setOddsAwayPGOver] = useState('')
  const [oddsAwayPGUnder, setOddsAwayPGUnder] = useState('')
  const [s1Line, setS1Line] = useState('9.5')
  const [oddsS1Over, setOddsS1Over] = useState('')
  const [oddsS1Under, setOddsS1Under] = useState('')
  const [oddsTbYes, setOddsTbYes] = useState('')
  const [oddsTbNo, setOddsTbNo] = useState('')
  const [oddsS1mHH, setOddsS1mHH] = useState('')
  const [oddsS1mAA, setOddsS1mAA] = useState('')

  useEffect(() => {
    let alive = true
    Promise.all([fetchSportRankings('tennis'), fetchSportDaily('tennis')])
      .then(([rk, dl]) => {
        if (!alive) return
        setRankingsPayload(rk)
        setDailyPayload(dl)
        const up = dl?.upcoming_matches || []
        const pls = rk?.players || []
        if (up.length > 0) {
          setBoardSource('upcoming')
          const pool = up[0].tour === 'WTA' ? 'WTA' : 'ATP'
          setCalcTour(pool)
          setCalcSurface(up[0].surface || 'Hard')
          setCalcIndoor(Boolean(up[0].indoor))
          setCalcBestOf(up[0].best_of || 3)
          setHomeKey(`${pool}::${up[0].home_team}`)
          setAwayKey(`${pool}::${up[0].away_team}`)
        } else if (pls.length >= 2) {
          setBoardSource('recent')
          setCalcTour('ATP')
          const pool = pls.filter(p => p.tour === 'ATP')
          setHomeKey(`ATP::${(pool[0] || pls[0]).player}`)
          setAwayKey(`ATP::${(pool[1] || pls[1]).player}`)
        }
        setLoading(false)
      })
      .catch(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [])

  const players = rankingsPayload?.players || []
  const surfBaselines = rankingsPayload?.surface_baselines || {}
  const upcomingMatches = dailyPayload?.upcoming_matches || []
  const recentMatches = dailyPayload?.recent_matches || []
  const gradeSummary = dailyPayload?.grade_summary || {}

  const { playerMap, playersByTour } = useMemo(() => {
    const map = new Map()
    const byTour = { ATP: [], WTA: [] }
    for (const p of players) {
      const k = `${p.tour}::${p.player}`
      map.set(k, p)
      ;(byTour[p.tour] ||= []).push(p)
    }
    for (const m of [...upcomingMatches, ...recentMatches]) {
      const pool = m.tour === 'WTA' ? 'WTA' : 'ATP'
      const hk = `${pool}::${m.home_team}`
      const ak = `${pool}::${m.away_team}`
      if (!map.has(hk)) {
        const fb = buildFallbackPlayer(pool, m.home_team, m.home_name, m.profiles?.home)
        map.set(hk, fb)
        byTour[pool].push(fb)
      }
      if (!map.has(ak)) {
        const fb = buildFallbackPlayer(pool, m.away_team, m.away_name, m.profiles?.away)
        map.set(ak, fb)
        byTour[pool].push(fb)
      }
    }
    for (const t of Object.keys(byTour)) {
      byTour[t].sort((a, b) => (a.player_name || a.player).localeCompare(b.player_name || b.player))
    }
    return { playerMap: map, playersByTour: byTour }
  }, [players, upcomingMatches, recentMatches])

  const tourPool = playersByTour[calcTour] || playersByTour.ATP || players
  const homeObj = playerMap.get(homeKey) || tourPool[0] || null
  const awayObj = playerMap.get(awayKey) || tourPool[1] || tourPool[0] || null

  const projection = useMemo(() => {
    if (!homeObj || !awayObj) return null
    return evaluateTennisMatchup(homeObj, awayObj, surfBaselines, {
      tour: calcTour,
      surface: calcSurface,
      indoor: calcIndoor,
      bestOf: calcBestOf,
      homeB2b,
      awayB2b,
    })
  }, [homeObj, awayObj, surfBaselines, calcTour, calcSurface, calcIndoor, calcBestOf, homeB2b, awayB2b])

  const edges = useMemo(() => {
    if (!projection || !homeObj || !awayObj) return []
    const out = []
    const hNm = homeObj.player_name || homeObj.player
    const aNm = awayObj.player_name || awayObj.player
    const add = (label, prob, raw) => {
      const dec = parseOddsToDecimal(raw)
      if (!dec || prob == null) return
      const res = calcTennisEv(prob, dec)
      if (res) out.push({ label, ...res })
    }
    add(`ML ${hNm}`, projection.p_home_win, oddsMlHome)
    add(`ML ${aNm}`, projection.p_away_win, oddsMlAway)

    const sh = projection.set_handicaps?.[`home_${setHcpLine}`]
    if (sh) {
      const aSp = setHcpLine.startsWith('-') ? `+${setHcpLine.slice(1)}` : `-${setHcpLine.slice(1)}`
      add(`${hNm} ${setHcpLine} Sets`, sh.home_cover, oddsSetHcpHome)
      add(`${aNm} ${aSp} Sets`, sh.away_cover, oddsSetHcpAway)
    }

    const totO = lookupOuProb(projection.total_games_ou, totGamesLine)
    if (totO) {
      add(`Total Games Over ${totGamesLine}`, totO.over, oddsTotOver)
      add(`Total Games Under ${totGamesLine}`, totO.under, oddsTotUnder)
    }

    const spG = Number(gHcpLine)
    const gh = lookupHcpProb(projection.game_handicaps, spG)
    if (gh) {
      const aG = -spG
      add(`${hNm} ${spG >= 0 ? '+' : ''}${spG.toFixed(1)} Games`, gh.home_cover, oddsGHcpHome)
      add(`${aNm} ${aG >= 0 ? '+' : ''}${aG.toFixed(1)} Games`, gh.away_cover, oddsGHcpAway)
    }

    const pgh = projection.player_games_ou?.home?.[homePGamesLine]
    if (pgh) {
      add(`${hNm} Games Over ${homePGamesLine}`, pgh.over, oddsHomePGOver)
      add(`${hNm} Games Under ${homePGamesLine}`, pgh.under, oddsHomePGUnder)
    }
    const pga = projection.player_games_ou?.away?.[awayPGamesLine]
    if (pga) {
      add(`${aNm} Games Over ${awayPGamesLine}`, pga.over, oddsAwayPGOver)
      add(`${aNm} Games Under ${awayPGamesLine}`, pga.under, oddsAwayPGUnder)
    }

    const s1o = projection.s1_totals_ou?.[s1Line]
    if (s1o) {
      add(`Set 1 Over ${s1Line}`, s1o.over, oddsS1Over)
      add(`Set 1 Under ${s1Line}`, s1o.under, oddsS1Under)
    }
    add('Tiebreak Played Yes', projection.p_tiebreak_yes, oddsTbYes)
    add('Tiebreak Played No', 1 - projection.p_tiebreak_yes, oddsTbNo)
    add(`1st Set/Match ${hNm}/${hNm}`, projection.s1_match?.['H/H'], oddsS1mHH)
    add(`1st Set/Match ${aNm}/${aNm}`, projection.s1_match?.['A/A'], oddsS1mAA)

    return out.sort((a, b) => b.evPct - a.evPct)
  }, [
    projection, homeObj, awayObj,
    oddsMlHome, oddsMlAway, setHcpLine, oddsSetHcpHome, oddsSetHcpAway,
    totGamesLine, oddsTotOver, oddsTotUnder, gHcpLine, oddsGHcpHome, oddsGHcpAway,
    homePGamesLine, oddsHomePGOver, oddsHomePGUnder, awayPGamesLine, oddsAwayPGOver, oddsAwayPGUnder,
    s1Line, oddsS1Over, oddsS1Under, oddsTbYes, oddsTbNo, oddsS1mHH, oddsS1mAA,
  ])

  const loadMatchIntoCalculator = (m) => {
    const pool = m.tour === 'WTA' ? 'WTA' : 'ATP'
    const bo = m.best_of || 3
    setCalcTour(pool)
    setCalcSurface(m.surface || 'Hard')
    setCalcIndoor(Boolean(m.indoor))
    setCalcBestOf(bo)
    setHomeKey(`${pool}::${m.home_team}`)
    setAwayKey(`${pool}::${m.away_team}`)
    setHomeB2b(Boolean(m.profiles?.home?.is_b2b))
    setAwayB2b(Boolean(m.profiles?.away?.is_b2b))
    const mo = m.market_odds || {}
    const fairG = m.fair_lines?.total_games || (bo === 5 ? '36.5' : (pool === 'WTA' ? '21.5' : '22.5'))
    const manTot = m.market_total ?? mo.total_line
    setTotGamesLine(manTot != null ? Number(manTot).toFixed(1) : fairG)

    const manSp = m.market_spread ?? mo.spread_line
    setGHcpLine(manSp != null ? `${Number(manSp) >= 0 ? '+' : ''}${Number(manSp).toFixed(1)}` : (bo === 5 ? '-4.5' : '-2.5'))

    const ml = mo.consensus_h2h_odds || m.market_ml_odds || []
    setOddsMlHome(ml[0] ? String(ml[0]) : '')
    setOddsMlAway(ml[1] ? String(ml[1]) : '')
    setOddsTotOver(m.odds_over ? String(m.odds_over) : (mo.consensus_total_odds?.[0] ? String(mo.consensus_total_odds[0]) : ''))
    setOddsTotUnder(m.odds_under ? String(m.odds_under) : (mo.consensus_total_odds?.[1] ? String(mo.consensus_total_odds[1]) : ''))
    setOddsGHcpHome(m.odds_spread_home ? String(m.odds_spread_home) : (mo.consensus_spread_odds?.[0] ? String(mo.consensus_spread_odds[0]) : ''))
    setOddsGHcpAway(m.odds_spread_away ? String(m.odds_spread_away) : (mo.consensus_spread_odds?.[1] ? String(mo.consensus_spread_odds[1]) : ''))

    if (mo.set_spread_line != null && mo.set_consensus_spread_odds?.length >= 2) {
      const ss = Number(mo.set_spread_line)
      setSetHcpLine(`${ss >= 0 ? '+' : ''}${ss.toFixed(1)}`)
      setOddsSetHcpHome(String(mo.set_consensus_spread_odds[0]))
      setOddsSetHcpAway(String(mo.set_consensus_spread_odds[1]))
    } else {
      setSetHcpLine('-1.5')
      setOddsSetHcpHome('')
      setOddsSetHcpAway('')
    }

    setOddsHomePGOver('')
    setOddsHomePGUnder('')
    setOddsAwayPGOver('')
    setOddsAwayPGUnder('')
    if (mo.p1_total_line != null && mo.p1_consensus_total_odds?.length >= 2) {
      setS1Line(Number(mo.p1_total_line).toFixed(1))
      setOddsS1Over(String(mo.p1_consensus_total_odds[0]))
      setOddsS1Under(String(mo.p1_consensus_total_odds[1]))
    } else {
      setS1Line('9.5')
      setOddsS1Over('')
      setOddsS1Under('')
    }
    setOddsTbYes('')
    setOddsTbNo('')
    setOddsS1mHH('')
    setOddsS1mAA('')
    setSubTab('calculator')
  }

  const handleSort = (col) => {
    if (sortCol === col) setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'))
    else {
      setSortCol(col)
      setSortDir(DEFAULT_ASC_COLS.has(col) ? 'asc' : 'desc')
    }
  }

  const Th = ({ col, label, title }) => (
    <th className={`trank-th ${sortCol === col ? 'sorted' : ''}`} onClick={() => handleSort(col)} title={title}>
      {label}
      {sortCol === col && <span className="trank-arrow">{sortDir === 'desc' ? '▼' : '▲'}</span>}
    </th>
  )

  const upcomingDates = useMemo(
    () => [...new Set(upcomingMatches.map(m => m.match_date).filter(Boolean))],
    [upcomingMatches]
  )

  const filteredRankings = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = players.filter(p => {
      if (tourFilter === 'ATP' && p.tour !== 'ATP') return false
      if (tourFilter === 'WTA' && p.tour !== 'WTA') return false
      if ((p.matches_played || 0) < minMatches) return false
      if (q && !(p.player_name || '').toLowerCase().includes(q) && !p.player.toLowerCase().includes(q)) return false
      return true
    })
    rows.sort((a, b) => {
      const av = a[sortCol]
      const bv = b[sortCol]
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const cmp = typeof av === 'string' ? av.localeCompare(bv) : (av - bv)
      return sortDir === 'asc' ? cmp : -cmp
    })
    return rows
  }, [players, tourFilter, minMatches, search, sortCol, sortDir])

  if (loading) {
    return <div className="loading">Loading Global ATP / WTA / Challenger Tennis Engine…</div>
  }

  if (!rankingsPayload || players.length === 0) {
    return (
      <div className="empty-state">
        <p>Tennis T-Index data not synced yet. Run <code>python tennis/run_tennis_daily.py</code> to generate data.</p>
      </div>
    )
  }

  const effectiveSource = (boardSource === 'upcoming' && upcomingMatches.length > 0) ? 'upcoming' : 'recent'
  const rawBoard = (effectiveSource === 'upcoming' ? upcomingMatches : recentMatches).filter(
    m => matchesTour(m.tour, tourFilter) && (surfaceFilter === 'ALL' || m.surface === surfaceFilter)
  )

  const boardMatchesToShow = rawBoard.filter(m => {
    if (effectiveSource === 'upcoming' && dateFilter !== 'all' && m.match_date !== dateFilter) return false
    if (strongOnly && m.alignment !== 'STRONG') return false
    if (boardFilter === 'tot215') {
      const o = m.total_games_ou?.['21.5'] || m.total_games_ou?.['36.5']
      return o && Math.max(o.over ?? 0, o.under ?? 0) >= 0.60
    }
    if (boardFilter === 'tb_yes') {
      return Math.max(m.p_tiebreak_yes ?? 0, 1 - (m.p_tiebreak_yes ?? 0)) >= 0.55
    }
    if (boardFilter === 'dog_p35') {
      const gHcp = m.game_handicaps || {}
      const dogP = (m.p_home_win ?? 0.5) < 0.5
        ? (gHcp['home_+3.5']?.home_cover ?? 0)
        : (gHcp['home_-3.5']?.away_cover ?? 0)
      return dogP >= 0.55
    }
    if (boardFilter === 'fav_20') {
      const sh = m.set_handicaps || {}
      const favP = (m.p_home_win ?? 0.5) >= 0.5 ? (sh['home_-1.5']?.home_cover ?? 0) : (sh['home_+1.5']?.away_cover ?? 0)
      return favP >= 0.55
    }
    if (boardFilter === 's1m') {
      const s1m = m.s1_match || {}
      return Math.max(s1m['H/H'] ?? 0, s1m['A/A'] ?? 0) >= 0.60
    }
    if (boardFilter === 's1_95') {
      const s1o = m.s1_totals_ou?.['9.5']
      return s1o && Math.max(s1o.over ?? 0, s1o.under ?? 0) >= 0.58
    }
    return true
  })

  const activeGameLines = calcBestOf === 5 ? BO5_GAME_LINES : BO3_GAME_LINES
  const activeGHcpSpreads = calcBestOf === 5 ? GAME_HCP_SPREADS_BO5 : GAME_HCP_SPREADS_BO3

  return (
    <div className="trank-wrapper">
      <div className="trank-header-card">
        <div className="trank-title-block">
          <h2>Blowrout T-Index — Global ATP, WTA &amp; Challenger Engine</h2>
          <p>
            {rankingsPayload.total_matches_indexed?.toLocaleString()} matches indexed through {rankingsPayload.latest_match_date} ·{' '}
            {players.length} players · Surface-Split Elo + Hold/Break Log5 + Hierarchical Point→Game→Set→Match DP &amp; MC
          </p>
        </div>

        <div className="trank-tabs">
          <button className={`trank-tab ${subTab === 'boards' ? 'active' : ''}`} onClick={() => setSubTab('boards')}>
            {upcomingMatches.length > 0 ? `Upcoming Matches (${upcomingMatches.length})` : `Latest Graded (${recentMatches.length})`}
          </button>
          <button className={`trank-tab ${subTab === 'calculator' ? 'active' : ''}`} onClick={() => setSubTab('calculator')}>
            Matchup &amp; EV Calculator
          </button>
          <button className={`trank-tab ${subTab === 'power' ? 'active' : ''}`} onClick={() => setSubTab('power')}>
            T-Index Rankings
          </button>
        </div>
      </div>

      {subTab !== 'calculator' && (
        <div className="trank-filters" style={{ marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
          {TOUR_TABS.map(tt => (
            <button key={tt.id} className={`trank-tab ${tourFilter === tt.id ? 'active' : ''}`} onClick={() => setTourFilter(tt.id)}>
              {tt.label}
            </button>
          ))}
          {subTab === 'boards' && SURFACE_TABS.map(st => (
            <button key={st.id} className={`trank-tab ${surfaceFilter === st.id ? 'active' : ''}`} onClick={() => setSurfaceFilter(st.id)}>
              {st.label}
            </button>
          ))}
        </div>
      )}

      {/* TAB 1: SLATE BOARD */}
      {subTab === 'boards' && (
        <>
          <div className="trank-header-card">
            <div className="trank-title-block">
              <h2>
                {effectiveSource === 'upcoming'
                  ? `Upcoming Tennis Matches (${boardMatchesToShow.length})`
                  : `Latest Graded Tennis Matches (${(gradeSummary.dates || []).slice(-3).join(', ')})`}
              </h2>
              {effectiveSource === 'upcoming' ? (
                <p>
                  Starter Markets: Fair ML · Total Games O/U · Game Handicaps (±3.5 / ±4.5) · -1.5 Set Hcp · Tiebreak Yes/No · Set 1 / Match Double
                </p>
              ) : (
                gradeSummary.evaluated > 0 && (
                  <p>
                    Zero-Lookahead Verification ({gradeSummary.evaluated} matches): ML <b>{gradeSummary.ml_accuracy_pct}%</b>
                    {gradeSummary.strong_n > 0 && ` · STRONG ${gradeSummary.strong_accuracy_pct}% (${gradeSummary.strong_n})`}
                    {gradeSummary.ou21_65_accuracy_pct != null && ` · Games 21.5 >=65%: ${gradeSummary.ou21_65_accuracy_pct}% (${gradeSummary.ou21_65_n})`}
                    {gradeSummary.tb60_accuracy_pct != null && ` · Tiebreak >=60%: ${gradeSummary.tb60_accuracy_pct}% (${gradeSummary.tb60_n})`}
                  </p>
                )
              )}
            </div>

            <div className="trank-filters" style={{ flexWrap: 'wrap', gap: 6 }}>
              {upcomingMatches.length > 0 && (
                <>
                  <button className={`trank-tab ${effectiveSource === 'upcoming' ? 'active' : ''}`} onClick={() => setBoardSource('upcoming')}>
                    Upcoming ({upcomingMatches.filter(m => matchesTour(m.tour, tourFilter) && (surfaceFilter === 'ALL' || m.surface === surfaceFilter)).length})
                  </button>
                  <button className={`trank-tab ${effectiveSource === 'recent' ? 'active' : ''}`} onClick={() => setBoardSource('recent')}>
                    Latest Graded ({recentMatches.filter(m => matchesTour(m.tour, tourFilter) && (surfaceFilter === 'ALL' || m.surface === surfaceFilter)).length})
                  </button>
                </>
              )}
              {effectiveSource === 'upcoming' && upcomingDates.length > 1 && (
                <select className="control-select" value={dateFilter} onChange={e => setDateFilter(e.target.value)}>
                  <option value="all">All Dates ({rawBoard.length})</option>
                  {upcomingDates.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              )}
              <button className={`trank-tab ${strongOnly ? 'active' : ''}`} onClick={() => setStrongOnly(prev => !prev)}>
                STRONG Only ({rawBoard.filter(m => m.alignment === 'STRONG').length})
              </button>
              <button className={`trank-tab ${boardFilter === 'all' ? 'active' : ''}`} onClick={() => setBoardFilter('all')}>
                All Markets ({strongOnly ? rawBoard.filter(m => m.alignment === 'STRONG').length : rawBoard.length})
              </button>
              {BOARD_MARKET_FILTERS.map(([id, label, tip]) => (
                <button key={id} className={`trank-tab ${boardFilter === id ? 'active' : ''}`} onClick={() => setBoardFilter(id)} title={tip}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <th className="trank-th">Event / Surface</th>
                  <th className="trank-th">Matchup (Player 1 vs Player 2)</th>
                  <th className="trank-th">ML Fair Odds</th>
                  <th className="trank-th">Set Score &amp; ±1.5 Sets</th>
                  <th className="trank-th">Total Games O/U</th>
                  <th className="trank-th">Game Hcp (±3.5)</th>
                  <th className="trank-th">Tiebreak / 1st Set</th>
                  <th className="trank-th">Tier</th>
                  <th className="trank-th">Book / Result</th>
                </tr>
              </thead>
              <tbody>
                {boardMatchesToShow.map((m) => {
                  const act = m.actual
                  const hp = m.profiles?.home
                  const ap = m.profiles?.away
                  const evT = m.market_eval?.total
                  const balG = (!evT && boardFilter !== 'tot215')
                    ? (m.fair_lines?.total_games ? { line: m.fair_lines.total_games, ...(m.fair_lines.total_games_probs || {}) } : pickBalancedOu(m.total_games_ou))
                    : null
                  const gLine = evT ? String(evT.line) : (balG ? balG.line : (m.best_of === 5 ? '36.5' : '21.5'))
                  const gou = evT
                    ? { over: evT.over_prob, under: evT.under_prob }
                    : (balG ? { over: balG.over, under: balG.under } : (m.total_games_ou?.[gLine] || m.total_games_ou?.['21.5'] || {}))
                  const gDir = (gou.over ?? 0.5) >= (gou.under ?? 0.5) ? 'O' : 'U'
                  const gProb = Math.max(gou.over ?? 0, gou.under ?? 0)
                  const gBookOdd = evT ? (gDir === 'O' ? evT.over_odd : evT.under_odd) : null
                  const topSc = Object.entries(m.score_probs || {}).sort((a, b) => b[1] - a[1])[0]

                  const favH = (m.p_home_win ?? 0.5) >= 0.5
                  const favM15 = favH ? (m.set_handicaps?.['home_-1.5']?.home_cover ?? 0) : (m.set_handicaps?.['home_+1.5']?.away_cover ?? 0)
                  const evS = m.market_eval?.spread
                  const balGHcp = m.fair_lines?.game_hcp || pickBalancedHcp(m.game_handicaps)
                  const dispHcp = (boardFilter !== 'dog_p35' && evS)
                    ? ((evS.home_cover >= evS.away_cover)
                        ? { label: `Mkt P1 ${evS.line >= 0 ? '+' : ''}${evS.line.toFixed(1)}`, prob: evS.home_cover, odd: evS.home_odd }
                        : { label: `Mkt P2 ${-evS.line >= 0 ? '+' : ''}${(-evS.line).toFixed(1)}`, prob: evS.away_cover, odd: evS.away_odd })
                    : (boardFilter !== 'dog_p35' && balGHcp)
                      ? ((balGHcp.home_cover >= balGHcp.away_cover)
                          ? { label: `Fair P1 ${balGHcp.line >= 0 ? '+' : ''}${balGHcp.line.toFixed(1)}`, prob: balGHcp.home_cover }
                          : { label: `Fair P2 ${-balGHcp.line >= 0 ? '+' : ''}${(-balGHcp.line).toFixed(1)}`, prob: balGHcp.away_cover })
                      : null
                  const dogP35 = favH ? (m.game_handicaps?.['home_-3.5']?.away_cover ?? 0) : (m.game_handicaps?.['home_+3.5']?.home_cover ?? 0)
                  const favM35 = favH ? (m.game_handicaps?.['home_-3.5']?.home_cover ?? 0) : (m.game_handicaps?.['home_+3.5']?.away_cover ?? 0)
                  const s1o95 = m.s1_totals_ou?.['9.5'] || {}
                  const s1m = m.s1_match || {}
                  const s1mPick = (s1m['H/H'] ?? 0) >= (s1m['A/A'] ?? 0) ? '1/1' : '2/2'
                  const s1mProb = Math.max(s1m['H/H'] ?? 0, s1m['A/A'] ?? 0)
                  const mktMl = m.market_ml_odds || m.market_odds?.consensus_h2h_odds

                  return (
                    <tr key={m.match_id} className="trank-row">
                      <td className="trank-td trank-mono" style={{ textAlign: 'left' }}>
                        <div className="trank-bold" style={{ color: 'var(--text-header)' }}>
                          <span className="trank-tier-pill trank-tier-b" style={{ marginRight: 5 }}>{m.tour}</span>
                          {m.surface}{m.indoor ? ' (I)' : ''}
                        </div>
                        <div className="trank-league-sub">
                          {m.tournament} · {m.match_date} {formatUtcShort(m.start_time_utc)}
                        </div>
                      </td>
                      <td className="trank-td trank-team-cell">
                        <div className="trank-team-name">
                          <span style={m.pick_side === 'home' ? { color: '#38bdf8' } : {}}>{m.home_name}</span>
                          {hp?.rank_official && <span className="trank-subpct"> (#{hp.rank_official})</span>}
                          {' vs '}
                          <span style={m.pick_side === 'away' ? { color: '#38bdf8' } : {}}>{m.away_name}</span>
                          {ap?.rank_official && <span className="trank-subpct"> (#{ap.rank_official})</span>}
                        </div>
                        <div className="trank-league-sub">
                          Elo: {hp?.composite_elo?.toFixed(0)} vs {ap?.composite_elo?.toFixed(0)} ·
                          Hold%: {hp?.hold_pct?.toFixed(1)}% / {ap?.hold_pct?.toFixed(1)}%
                        </div>
                      </td>
                      <td className="trank-td trank-mono trank-bold">
                        <div>
                          <span style={m.pick_side === 'home' ? { color: '#38bdf8' } : {}}>{(m.p_home_win * 100).toFixed(1)}%</span>
                          {' / '}
                          <span style={m.pick_side === 'away' ? { color: '#38bdf8' } : {}}>{(m.p_away_win * 100).toFixed(1)}%</span>
                        </div>
                        <div className="trank-subpct">{m.fair_odds_home?.toFixed(2)} / {m.fair_odds_away?.toFixed(2)}</div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>{topSc ? `${topSc[0]} (${(topSc[1] * 100).toFixed(0)}%)` : '—'}</div>
                        <div className="trank-subpct">Fav -1.5: {(favM15 * 100).toFixed(0)}%</div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div className="trank-bold">{m.expected_games?.toFixed(1)} g</div>
                        <div className="trank-subpct">
                          <span style={{ color: evT ? '#38bdf8' : '#94a3b8', marginRight: 3 }}>{evT ? 'Mkt' : 'Fair'}</span>
                          {gDir}{gLine} <span className={gProb >= 0.62 ? 'trank-pos-hi trank-bold' : ''}>{(gProb * 100).toFixed(0)}%</span>
                          {gBookOdd ? ` @${gBookOdd}` : ''}
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        {dispHcp ? (
                          <div>
                            {dispHcp.label}{' '}
                            <span className={dispHcp.prob >= 0.58 ? 'trank-pos-hi trank-bold' : ''}>{(dispHcp.prob * 100).toFixed(0)}%</span>
                            {dispHcp.odd ? <span className="trank-subpct"> @{dispHcp.odd}</span> : ''}
                          </div>
                        ) : (
                          <div>
                            Dog +3.5 <span className={dogP35 >= 0.58 ? 'trank-pos-hi trank-bold' : ''}>{(dogP35 * 100).toFixed(0)}%</span>
                          </div>
                        )}
                        <div className="trank-subpct">Dog +3.5 {(dogP35 * 100).toFixed(0)}% · Fav -3.5 {(favM35 * 100).toFixed(0)}%</div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>TB Yes: {(m.p_tiebreak_yes * 100).toFixed(0)}%</div>
                        <div className="trank-subpct">
                          S1 O9.5 {(s1o95.over * 100).toFixed(0)}% · {s1mPick} {(s1mProb * 100).toFixed(0)}%
                        </div>
                      </td>
                      <td className="trank-td">
                        <span className={`trank-tier-pill ${m.alignment === 'STRONG' ? 'trank-tier-s' : (m.alignment === 'LEAN' ? 'trank-tier-b' : '')}`}>
                          {m.alignment}
                        </span>
                      </td>
                      <td className="trank-td trank-mono">
                        {act ? (
                          <div>
                            <div className={act.ml_correct ? 'trank-pos-hi trank-bold' : 'trank-neg'}>
                              {act.home_sets}-{act.away_sets} ({act.total_games}g) {act.ml_correct ? '✓' : '✗'}
                            </div>
                            <div className="trank-subpct">
                              {(act.sets || []).map(s => `${s[0]}-${s[1]}`).join(' ')}
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'center' }}>
                            {m.top_play && Number(m.top_play.ev_pct) >= 2.5 && (
                              <span className="trank-tier-pill trank-tier-s" style={{ fontSize: 10 }}>
                                +{Number(m.top_play.ev_pct).toFixed(1)}% {m.top_play.market} @{m.top_play.book_odd}
                              </span>
                            )}
                            {(m.market_total != null || m.market_spread != null || (mktMl && mktMl.length >= 2)) && (
                              <span className="trank-subpct">
                                {mktMl && mktMl.length >= 2 ? `${mktMl[0]}/${mktMl[1]}` : ''}
                                {m.market_total != null ? ` · O/U ${m.market_total}` : ''}
                                {m.market_spread != null ? ` · P1 ${m.market_spread >= 0 ? '+' : ''}${m.market_spread}` : ''}
                              </span>
                            )}
                            <button className="control-btn" onClick={() => loadMatchIntoCalculator(m)}>
                              Scan EV
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* TAB 2: INTERACTIVE MATCHUP & EV CALCULATOR */}
      {subTab === 'calculator' && projection && homeObj && awayObj && (
        <div className="darts-calc-grid">
          <div className="darts-card">
            <div className="darts-card-title">Tennis Matchup Setup &amp; Surface Profile</div>
            <div className="darts-selectors" style={{ gridTemplateColumns: '0.7fr 1.2fr auto 1.2fr' }}>
              <div className="darts-field">
                <label>Tour / Surface</label>
                <div style={{ display: 'flex', gap: 4 }}>
                  <select
                    className="control-select"
                    value={calcTour}
                    onChange={e => {
                      const t = e.target.value
                      setCalcTour(t)
                      const pool = playersByTour[t] || []
                      if (pool.length >= 2) {
                        setHomeKey(`${t}::${pool[0].player}`)
                        setAwayKey(`${t}::${pool[1].player}`)
                      }
                      setTotGamesLine(calcBestOf === 5 ? '36.5' : (t === 'WTA' ? '21.5' : '22.5'))
                    }}
                  >
                    <option value="ATP">ATP</option>
                    <option value="WTA">WTA</option>
                  </select>
                  <select className="control-select" value={calcSurface} onChange={e => setCalcSurface(e.target.value)}>
                    <option value="Hard">Hard</option>
                    <option value="Clay">Clay</option>
                    <option value="Grass">Grass</option>
                  </select>
                </div>
              </div>
              <div className="darts-field">
                <label>Player 1 (Home)</label>
                <select className="control-select" value={`${homeObj.tour}::${homeObj.player}`} onChange={e => setHomeKey(e.target.value)}>
                  {tourPool.map(p => (
                    <option key={`${p.tour}::${p.player}`} value={`${p.tour}::${p.player}`}>
                      {p.player_name || p.player} ({Number(p.t_index).toFixed(0)})
                    </option>
                  ))}
                </select>
              </div>
              <button
                className="control-btn"
                title="Swap Players"
                style={{ alignSelf: 'flex-end', height: 34 }}
                onClick={() => {
                  const hk = `${homeObj.tour}::${homeObj.player}`
                  const ak = `${awayObj.tour}::${awayObj.player}`
                  setHomeKey(ak)
                  setAwayKey(hk)
                }}
              >
                ⇄
              </button>
              <div className="darts-field">
                <label>Player 2 (Away)</label>
                <select className="control-select" value={`${awayObj.tour}::${awayObj.player}`} onChange={e => setAwayKey(e.target.value)}>
                  {tourPool.map(p => (
                    <option key={`${p.tour}::${p.player}`} value={`${p.tour}::${p.player}`}>
                      {p.player_name || p.player} ({Number(p.t_index).toFixed(0)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="trank-filters" style={{ marginTop: 4 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                Format:
                <select
                  className="darts-mini-select"
                  value={calcBestOf}
                  onChange={e => {
                    const b = Number(e.target.value)
                    setCalcBestOf(b)
                    setTotGamesLine(b === 5 ? '36.5' : '21.5')
                    setGHcpLine(b === 5 ? '-4.5' : '-2.5')
                  }}
                >
                  <option value={3}>Best of 3 Sets</option>
                  <option value={5}>Best of 5 Sets (Slam)</option>
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={calcIndoor} onChange={e => setCalcIndoor(e.target.checked)} />
                Indoor Court
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={homeB2b} onChange={e => setHomeB2b(e.target.checked)} />
                P1 Short Rest
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={awayB2b} onChange={e => setAwayB2b(e.target.checked)} />
                P2 Short Rest
              </label>
            </div>

            <table className="trank-table" style={{ marginTop: 6 }}>
              <thead>
                <tr>
                  <th className="trank-th">Metric</th>
                  <th className="trank-th">{homeObj.player_name}</th>
                  <th className="trank-th">{awayObj.player_name}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['T-Index / Rank', `${Number(homeObj.t_index).toFixed(1)} (${homeObj.rank_official ? `#${homeObj.rank_official}` : '—'})`, `${Number(awayObj.t_index).toFixed(1)} (${awayObj.rank_official ? `#${awayObj.rank_official}` : '—'})`],
                  [`Elo (${calcSurface} / Overall)`, `${fmtNum(calcSurface === 'Clay' ? homeObj.elo_clay : (calcSurface === 'Grass' ? homeObj.elo_grass : homeObj.elo_hard), 0)} / ${fmtNum(homeObj.elo, 0)}`, `${fmtNum(calcSurface === 'Clay' ? awayObj.elo_clay : (calcSurface === 'Grass' ? awayObj.elo_grass : awayObj.elo_hard), 0)} / ${fmtNum(awayObj.elo, 0)}`],
                  ['Hold% / Break%', `${fmtNum(homeObj.hold_pct, 1, '%')} / ${fmtNum(homeObj.break_pct, 1, '%')}`, `${fmtNum(awayObj.hold_pct, 1, '%')} / ${fmtNum(awayObj.break_pct, 1, '%')}`],
                  ['Serve Pts Won / Return%', `${fmtNum(homeObj.spw, 1, '%')} / ${fmtNum(homeObj.rpw, 1, '%')}`, `${fmtNum(awayObj.spw, 1, '%')} / ${fmtNum(awayObj.rpw, 1, '%')}`],
                  ['Game Diff/Set · S1 Win%', `${homeObj.game_margin_per_set >= 0 ? '+' : ''}${fmtNum(homeObj.game_margin_per_set, 2)} · ${fmtNum(homeObj.s1_win_pct, 1, '%')}`, `${awayObj.game_margin_per_set >= 0 ? '+' : ''}${fmtNum(awayObj.game_margin_per_set, 2)} · ${fmtNum(awayObj.s1_win_pct, 1, '%')}`],
                ].map(([lbl, v1, v2]) => (
                  <tr key={lbl} className="trank-row">
                    <td className="trank-td" style={{ textAlign: 'left', fontWeight: 600 }}>{lbl}</td>
                    <td className="trank-td trank-mono trank-bold">{v1}</td>
                    <td className="trank-td trank-mono trank-bold">{v2}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="darts-proj-row">
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">{homeObj.player_name} ML</div>
                <div className="darts-kpi-val">{(projection.p_home_win * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds_home.toFixed(2)} ({decimalToAmerican(projection.fair_odds_home)})</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">{awayObj.player_name} ML</div>
                <div className="darts-kpi-val">{(projection.p_away_win * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds_away.toFixed(2)} ({decimalToAmerican(projection.fair_odds_away)})</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Total Games Exp</div>
                <div className="darts-kpi-val">{projection.expected_games.toFixed(1)}</div>
                <div className="darts-kpi-sub">O{totGamesLine}: {((lookupOuProb(projection.total_games_ou, totGamesLine)?.over ?? 0) * 100).toFixed(1)}% · U: {((lookupOuProb(projection.total_games_ou, totGamesLine)?.under ?? 0) * 100).toFixed(1)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Game Margin (1-2)</div>
                <div className="darts-kpi-val">{projection.expected_game_diff >= 0 ? '+' : ''}{projection.expected_game_diff.toFixed(1)}</div>
                <div className="darts-kpi-sub">{projection.expected_home_games.toFixed(1)} vs {projection.expected_away_games.toFixed(1)} g</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Tiebreak Yes</div>
                <div className="darts-kpi-val">{(projection.p_tiebreak_yes * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">S1 TB {(projection.p_s1_tiebreak_yes * 100).toFixed(1)}% · S1 O{s1Line}: {(projection.s1_totals_ou[s1Line]?.over * 100).toFixed(0)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">1st Set / Match</div>
                <div className="darts-kpi-val">{(Math.max(projection.s1_match['H/H'], projection.s1_match['A/A']) * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">1/1 {(projection.s1_match['H/H'] * 100).toFixed(0)}% · 2/2 {(projection.s1_match['A/A'] * 100).toFixed(0)}%</div>
              </div>
            </div>

            <div className="darts-scores-strip">
              <span className="darts-scores-lbl">Exact Set Scores:</span>
              {Object.entries(projection.score_probs)
                .sort((a, b) => b[1] - a[1])
                .map(([sc, pr]) => (
                  <span key={sc} className="darts-score-pill">
                    {sc}: <b>{(pr * 100).toFixed(1)}%</b>
                  </span>
                ))}
            </div>
          </div>

          <div className="darts-card">
            <div className="darts-card-title">Sportsbook Fair-Odds &amp; EV Edge Scanner</div>
            <p className="darts-help">
              Enter decimal (e.g. <code>1.90</code>) or American (e.g. <code>-115</code>, <code>+145</code>) odds across Starter Tennis Markets.
            </p>

            <div className="darts-odds-grid">
              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Match Moneyline</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`${homeObj.player_name} ML`} value={oddsMlHome} onChange={e => setOddsMlHome(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayObj.player_name} ML`} value={oddsMlAway} onChange={e => setOddsMlAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Set Handicap (P1)
                  <select className="darts-mini-select" value={setHcpLine} onChange={e => setSetHcpLine(e.target.value)}>
                    <option value="-1.5">-1.5</option>
                    <option value="+1.5">+1.5</option>
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`P1 ${setHcpLine}`} value={oddsSetHcpHome} onChange={e => setOddsSetHcpHome(e.target.value)} />
                  <input className="darts-input" placeholder="P2 opp" value={oddsSetHcpAway} onChange={e => setOddsSetHcpAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total Match Games O/U
                  <select className="darts-mini-select" value={totGamesLine} onChange={e => setTotGamesLine(e.target.value)}>
                    {[...new Set([totGamesLine, ...activeGameLines])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${totGamesLine}`} value={oddsTotOver} onChange={e => setOddsTotOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${totGamesLine}`} value={oddsTotUnder} onChange={e => setOddsTotUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Game Handicap (P1)
                  <select className="darts-mini-select" value={gHcpLine} onChange={e => setGHcpLine(e.target.value)}>
                    {[...new Set([gHcpLine, ...activeGHcpSpreads.map(sp => `${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`)])].sort((a, b) => Number(a) - Number(b)).map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`P1 ${gHcpLine}`} value={oddsGHcpHome} onChange={e => setOddsGHcpHome(e.target.value)} />
                  <input className="darts-input" placeholder="P2 opp" value={oddsGHcpAway} onChange={e => setOddsGHcpAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {homeObj.player_name} Games Won
                  <select className="darts-mini-select" value={homePGamesLine} onChange={e => setHomePGamesLine(e.target.value)}>
                    {PLAYER_GAMES_LINES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`P1 O ${homePGamesLine}`} value={oddsHomePGOver} onChange={e => setOddsHomePGOver(e.target.value)} />
                  <input className="darts-input" placeholder={`P1 U ${homePGamesLine}`} value={oddsHomePGUnder} onChange={e => setOddsHomePGUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {awayObj.player_name} Games Won
                  <select className="darts-mini-select" value={awayPGamesLine} onChange={e => setAwayPGamesLine(e.target.value)}>
                    {PLAYER_GAMES_LINES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`P2 O ${awayPGamesLine}`} value={oddsAwayPGOver} onChange={e => setOddsAwayPGOver(e.target.value)} />
                  <input className="darts-input" placeholder={`P2 U ${awayPGamesLine}`} value={oddsAwayPGUnder} onChange={e => setOddsAwayPGUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Set 1 Total Games
                  <select className="darts-mini-select" value={s1Line} onChange={e => setS1Line(e.target.value)}>
                    {S1_GAME_LINES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`S1 Over ${s1Line}`} value={oddsS1Over} onChange={e => setOddsS1Over(e.target.value)} />
                  <input className="darts-input" placeholder={`S1 Under ${s1Line}`} value={oddsS1Under} onChange={e => setOddsS1Under(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Tiebreak Played (Match)</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder="TB Yes" value={oddsTbYes} onChange={e => setOddsTbYes(e.target.value)} />
                  <input className="darts-input" placeholder="TB No" value={oddsTbNo} onChange={e => setOddsTbNo(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">1st Set &amp; Match Double</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder="1/1 (P1/P1)" value={oddsS1mHH} onChange={e => setOddsS1mHH(e.target.value)} />
                  <input className="darts-input" placeholder="2/2 (P2/P2)" value={oddsS1mAA} onChange={e => setOddsS1mAA(e.target.value)} />
                </div>
              </div>
            </div>

            {edges.length > 0 ? (
              <div className="darts-edges-list">
                {edges.map(e => {
                  const badgeCls = e.tier === 'BET' ? 'darts-tier-bet' : (e.tier === 'LEAN' ? 'darts-tier-lean' : 'darts-tier-pass')
                  return (
                    <div key={e.label} className="darts-edge-item">
                      <span className={`darts-tier-pill ${badgeCls}`}>{e.tier}</span>
                      <span className="darts-edge-mkt">{e.label}</span>
                      <span className="trank-mono">Book {e.bookDecimal.toFixed(2)} ({(e.impliedProb * 100).toFixed(1)}%) vs {(e.modelProb * 100).toFixed(1)}%</span>
                      <span className={`trank-mono trank-bold ${e.evPct >= 2.5 ? 'trank-pos-hi' : (e.evPct < 0 ? 'trank-neg' : '')}`}>
                        EV {e.evPct >= 0 ? '+' : ''}{e.evPct.toFixed(2)}% {e.qKellyPct > 0 ? `· ${e.qKellyPct.toFixed(1)}% K` : ''}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="darts-edges-empty">
                Quick Fair Odds Reference:
                <div className="darts-quick-grid">
                  {activeGameLines.slice(2, 8).map(l => {
                    const v = projection.total_games_ou[l]
                    return (
                      <div key={`g-${l}`} className="darts-quick-row">
                        <span>Games {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {S1_GAME_LINES.map(l => {
                    const v = projection.s1_totals_ou[l]
                    return (
                      <div key={`s1-${l}`} className="darts-quick-row">
                        <span>S1 {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: T-INDEX POWER RANKINGS */}
      {subTab === 'power' && (
        <>
          <div className="trank-filters">
            <input
              type="text"
              className="trank-search"
              placeholder="Search player (e.g. Sinner, Alcaraz, Swiatek, Sabalenka, Gauff)..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <select className="control-select" value={minMatches} onChange={e => setMinMatches(Number(e.target.value))}>
              <option value={8}>Min 8 Matches</option>
              <option value={25}>Min 25 Matches</option>
              <option value={50}>Min 50 Matches</option>
            </select>
            <div className="trank-subpct" style={{ marginLeft: 'auto' }}>
              Click Set P1 / Set P2 to price any surface matchup
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <Th col="overall_rank" label="#" title="Overall T-Index Rank" />
                  <Th col="player_name" label="PLAYER" title="Player Name & Tour" />
                  <Th col="rank_official" label="ATP/WTA#" title="Official Tour Ranking" />
                  <Th col="matches_played" label="MP" title="Indexed Matches" />
                  <Th col="t_index" label="T-INDEX" title="Composite Surface Elo + Game Margin + Ridge Strength" />
                  <Th col="elo" label="ELO" title="Overall Tour Elo" />
                  <Th col="elo_hard" label="HARD" title="Hard Court Elo" />
                  <Th col="elo_clay" label="CLAY" title="Clay Court Elo" />
                  <Th col="elo_grass" label="GRASS" title="Grass Court Elo" />
                  <Th col="hold_pct" label="HOLD%" title="Service Hold %" />
                  <Th col="break_pct" label="BRK%" title="Return Break %" />
                  <Th col="game_margin_per_set" label="G-DIFF/SET" title="Average Game Margin per Set" />
                </tr>
              </thead>
              <tbody>
                {filteredRankings.slice(0, 250).map(p => (
                  <tr key={`${p.tour}::${p.player}`} className="trank-row">
                    <td className="trank-td trank-rk">{p.tour_rank}</td>
                    <td className="trank-td trank-team-cell">
                      <div className="trank-team-name">
                        <span className="trank-tier-pill trank-tier-b" style={{ marginRight: 6 }}>{p.tour}</span>
                        {p.player_name}
                      </div>
                      <div className="trank-league-sub">
                        <button
                          className="trank-tier-pill trank-tier-b"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => {
                            setCalcTour(p.tour)
                            setHomeKey(`${p.tour}::${p.player}`)
                            setSubTab('calculator')
                          }}
                        >
                          Set P1
                        </button>
                        <button
                          className="trank-tier-pill trank-tier-a"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => {
                            setCalcTour(p.tour)
                            setAwayKey(`${p.tour}::${p.player}`)
                            setSubTab('calculator')
                          }}
                        >
                          Set P2
                        </button>
                      </div>
                    </td>
                    <td className="trank-td trank-mono">{p.rank_official ? `#${p.rank_official}` : '—'}</td>
                    <td className="trank-td trank-mono">{p.matches_played}</td>
                    <td className="trank-td trank-mono trank-bold" style={{ color: '#38bdf8' }}>{fmtNum(p.t_index, 1)}</td>
                    <td className="trank-td trank-mono trank-bold">{fmtNum(p.elo, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.elo_hard, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.elo_clay, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.elo_grass, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.hold_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.break_pct, 1, '%')}</td>
                    <td className={`trank-td trank-mono ${p.game_margin_per_set >= 0.6 ? 'trank-pos-hi' : (p.game_margin_per_set <= -0.6 ? 'trank-neg' : '')}`}>
                      {p.game_margin_per_set >= 0 ? '+' : ''}{fmtNum(p.game_margin_per_set, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
