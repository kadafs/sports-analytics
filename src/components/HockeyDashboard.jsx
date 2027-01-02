import { useState, useEffect, useMemo } from 'react'
import { fetchHockeyRankings, fetchHockeyDaily } from '../api'
import {
  evaluateHockeyMatchup,
  parseOddsToDecimal,
  decimalToAmerican,
  calcHockeyEv,
  lookupOuProb,
  lookupHockeyTotalProb,
  pickTeamTotalDisplay,
} from '../hockeyEngine'

const DEFAULT_ASC_COLS = new Set(['overall_rank', 'def_reg', 'xga_rate', 'p1_ga'])
const NA_LEAGUES = new Set(['NHL', 'AHL', 'PWHL', 'NCAA_MEN'])
const EURO_TIER_A = new Set(['LIIGA', 'SHL', 'ALLSVENSKAN', 'MESTIS'])
const LEAGUE_ORDER = [
  'NHL', 'AHL', 'PWHL', 'NCAA_MEN',
  'LIIGA', 'SHL', 'ALLSVENSKAN', 'MESTIS',
  'DEL', 'DEL2', 'SWISS_NL', 'CZECH_EXTRALIGA', 'ICEHL', 'KHL', 'DENMARK', 'NORWAY',
]
const LEAGUE_LABELS = {
  NHL: 'NHL',
  AHL: 'AHL',
  PWHL: 'PWHL',
  NCAA_MEN: 'NCAA D1 Men',
  LIIGA: 'Finland Liiga',
  SHL: 'Sweden SHL',
  ALLSVENSKAN: 'HockeyAllsvenskan',
  MESTIS: 'Finland Mestis',
  DEL: 'Germany DEL',
  DEL2: 'Germany DEL2',
  SWISS_NL: 'Swiss NL',
  CZECH_EXTRALIGA: 'Czech Extraliga',
  ICEHL: 'Austria ICEHL',
  KHL: 'KHL',
  DENMARK: 'Denmark Metal',
  NORWAY: 'Norway EHL',
}
const REGION_TABS = [
  { id: 'ALL', label: 'All Regions' },
  { id: 'NA', label: 'North America' },
  { id: 'EURO_A', label: 'Europe Auto-EV' },
  { id: 'EURO_B', label: 'Europe Tier B' },
]

function matchesRegion(lg, regionFilter) {
  if (regionFilter === 'ALL') return true
  if (regionFilter === 'NA') return NA_LEAGUES.has(lg)
  if (regionFilter === 'EURO_A') return EURO_TIER_A.has(lg)
  if (regionFilter === 'EURO_B') return !NA_LEAGUES.has(lg) && !EURO_TIER_A.has(lg)
  return true
}

const TOTAL_LINE_OPTIONS = ['3.5', '4.5', '5.5', '6.0', '6.5', '7.5']
const BOARD_MARKET_FILTERS = [
  ['tt_o15', 'TT O1.5 ≥85%', 'OOS: 87.5% OT / 87.7% 60m (88.9% STRONG) · Team Over 1.5 >= 85%'],
  ['o35', 'Total O3.5 ≥85%', 'OOS: 87.1% Global (88.1% STRONG) · Full Game Over 3.5 >= 85%'],
  ['tt_u35', 'TT U3.5 ≥80%', 'OOS: 82.2% OT / 82.6% 60m (83.6% STRONG 60m) · Team Under 3.5 >= 80%'],
  ['dc76', '60m DC ≥76%', 'OOS: 80.7% Global (80.2% NA / 80.8% Euro) · 60m Double Chance >= 76%'],
  ['o45', 'Total O4.5 ≥78%', 'OOS: 80.6% Global (82.7% STRONG) · Full Game Over 4.5 >= 78%'],
  ['tt_o25', 'TT O2.5 ≥65%', 'OOS: 69.3% Global (72.2% STRONG) · Team Over 2.5 >= 65%'],
  ['dog_p15', 'Dog +1.5 ≥65%', 'OOS: 68.2% Global · Underdog +1.5 Puckline >= 65%'],
  ['tt_u25', 'TT U2.5 ≥60%', 'OOS: 63.4% OT (69.1% NA) / 63.8% 60m · Team Under 2.5 >= 60%'],
  ['btts2', 'BTTS 2+ ≥60%', 'OOS: 62.3% Global (63.4% NA) · Both Teams Score 2+ >= 60%'],
  ['p1_15', '1P 1.5 ≥58%', 'OOS: 59.8% Global (61.1% O1.5 / 59.2% U1.5) · 1st Period O/U 1.5 >= 58%'],
  ['fav_m15', 'Fav -1.5 ≥40%', 'OOS: 48.0% Global · Favorite -1.5 Puckline >= 40%'],
]
const P1_LINE_OPTIONS = ['0.5', '1.5', '2.5']
const TEAM_TOTAL_LINE_OPTIONS = ['1.5', '2.5', '3.5']

function fmtNum(v, d = 2, suffix = '') {
  if (v == null || Number.isNaN(Number(v))) return '—'
  return `${Number(v).toFixed(d)}${suffix}`
}

function formatUtcShort(isoStr) {
  if (!isoStr) return ''
  const ms = Date.parse(isoStr)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function buildFallbackTeam(league, teamCode, teamName, prof) {
  return {
    league,
    team: teamCode,
    team_name: teamName || teamCode,
    overall_rank: null,
    league_rank: null,
    matches_played: prof?.matches_played ?? 0,
    h_index: 100.0,
    elo: prof?.elo ?? 1500.0,
    pts_pct: prof?.pts_pct ?? 50.0,
    att_reg: prof?.att_reg ?? 2.95,
    def_reg: prof?.def_reg ?? 2.95,
    att_recent: prof?.att_reg ?? 2.95,
    def_recent: prof?.def_reg ?? 2.95,
    xgf_rate: prof?.xgf ?? 2.95,
    xga_rate: prof?.xga ?? 2.95,
    shot_share: prof?.shot_share ?? 50.0,
    pp_pct: prof?.pp_pct ?? 20.0,
    pk_pct: prof?.pk_pct ?? 80.0,
    p1_gf: (prof?.att_reg ?? 2.95) * 0.295,
    p1_ga: (prof?.def_reg ?? 2.95) * 0.295,
    default_goalie: prof?.goalie || null,
  }
}

export default function HockeyDashboard() {
  const [rankingsPayload, setRankingsPayload] = useState(null)
  const [dailyPayload, setDailyPayload] = useState(null)
  const [loading, setLoading] = useState(true)

  const [subTab, setSubTab] = useState('boards') // 'boards' | 'calculator' | 'power'
  const [regionFilter, setRegionFilter] = useState('ALL') // 'ALL' | 'NA' | 'EURO_A' | 'EURO_B'
  const [leagueFilter, setLeagueFilter] = useState('ALL')

  // Board sub-controls
  const [boardSource, setBoardSource] = useState('upcoming') // 'upcoming' | 'recent'
  const [strongOnly, setStrongOnly] = useState(false)
  const [boardFilter, setBoardFilter] = useState('all') // 'all' | 'tt_o15' | 'o35' | 'tt_u35' | 'dc76' | 'o45' | 'tt_o25' | 'dog_p15' | 'tt_u25' | 'btts2' | 'p1_15' | 'fav_m15'
  const [dateFilter, setDateFilter] = useState('all')

  // Power Rankings controls
  const [search, setSearch] = useState('')
  const [minMatches, setMinMatches] = useState(5)
  const [sortCol, setSortCol] = useState('h_index')
  const [sortDir, setSortDir] = useState('desc')

  // Calculator state
  const [calcLeague, setCalcLeague] = useState('NHL')
  const [homeKey, setHomeKey] = useState('')
  const [awayKey, setAwayKey] = useState('')
  const [homeB2b, setHomeB2b] = useState(false)
  const [awayB2b, setAwayB2b] = useState(false)
  const [oddsMlHome, setOddsMlHome] = useState('')
  const [oddsMlAway, setOddsMlAway] = useState('')
  const [oddsRegHome, setOddsRegHome] = useState('')
  const [oddsRegDraw, setOddsRegDraw] = useState('')
  const [oddsRegAway, setOddsRegAway] = useState('')
  const [plLine, setPlLine] = useState('-1.5')
  const [oddsPlHome, setOddsPlHome] = useState('')
  const [oddsPlAway, setOddsPlAway] = useState('')
  const [totLine, setTotLine] = useState('5.5')
  const [oddsTotOver, setOddsTotOver] = useState('')
  const [oddsTotUnder, setOddsTotUnder] = useState('')
  const [ttSettlement, setTtSettlement] = useState('incl_ot') // 'incl_ot' | 'reg_60m'
  const [homeTtLine, setHomeTtLine] = useState('2.5')
  const [oddsHomeTtOver, setOddsHomeTtOver] = useState('')
  const [oddsHomeTtUnder, setOddsHomeTtUnder] = useState('')
  const [awayTtLine, setAwayTtLine] = useState('2.5')
  const [oddsAwayTtOver, setOddsAwayTtOver] = useState('')
  const [oddsAwayTtUnder, setOddsAwayTtUnder] = useState('')
  const [p1Line, setP1Line] = useState('1.5')
  const [oddsP1Over, setOddsP1Over] = useState('')
  const [oddsP1Under, setOddsP1Under] = useState('')
  const [oddsBttsYes, setOddsBttsYes] = useState('')
  const [oddsBttsNo, setOddsBttsNo] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([fetchHockeyRankings(), fetchHockeyDaily()])
      .then(([rData, dData]) => {
        if (!alive) return
        setRankingsPayload(rData)
        setDailyPayload(dData)
        const up = dData?.upcoming_matches || []
        const teams = rData?.teams || []
        if (up.length > 0) {
          setSubTab('boards')
          setBoardSource('upcoming')
          setCalcLeague(up[0].league || 'NHL')
          setHomeKey(`${up[0].league}::${up[0].home_team}`)
          setAwayKey(`${up[0].league}::${up[0].away_team}`)
        } else {
          setBoardSource('recent')
          if (teams.length >= 2) {
            const nhl = teams.filter(t => t.league === 'NHL')
            const pool = nhl.length >= 2 ? nhl : teams
            setCalcLeague(pool[0].league)
            setHomeKey(`${pool[0].league}::${pool[0].team}`)
            setAwayKey(`${pool[1].league}::${pool[1].team}`)
          }
        }
        setLoading(false)
      })
      .catch(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [])

  const teams = rankingsPayload?.teams || []
  const baselines = rankingsPayload?.league_baselines || {}
  const upcomingMatches = dailyPayload?.upcoming_matches || []
  const recentMatches = dailyPayload?.recent_matches || []
  const gradeSummary = dailyPayload?.grade_summary || {}

  const { teamMap, teamsByLeague } = useMemo(() => {
    const map = new Map()
    const byLg = { NHL: [], AHL: [], PWHL: [] }
    for (const t of teams) {
      const k = `${t.league}::${t.team}`
      map.set(k, t)
      if (!byLg[t.league]) byLg[t.league] = []
      byLg[t.league].push(t)
    }
    for (const match of [...upcomingMatches, ...recentMatches]) {
      const hk = `${match.league}::${match.home_team}`
      const ak = `${match.league}::${match.away_team}`
      if (!map.has(hk)) {
        const fb = buildFallbackTeam(match.league, match.home_team, match.home_name, match.profiles?.home)
        map.set(hk, fb)
        ;(byLg[match.league] ||= []).push(fb)
      }
      if (!map.has(ak)) {
        const fb = buildFallbackTeam(match.league, match.away_team, match.away_name, match.profiles?.away)
        map.set(ak, fb)
        ;(byLg[match.league] ||= []).push(fb)
      }
    }
    for (const lg of Object.keys(byLg)) {
      byLg[lg].sort((a, b) => (a.team_name || a.team).localeCompare(b.team_name || b.team))
    }
    return { teamMap: map, teamsByLeague: byLg }
  }, [teams, upcomingMatches, recentMatches])

  const leaguePool = teamsByLeague[calcLeague] || teamsByLeague.NHL || teams
  const homeTeamObj = teamMap.get(homeKey) || leaguePool[0] || null
  const awayTeamObj = teamMap.get(awayKey) || leaguePool[1] || leaguePool[0] || null

  const projection = useMemo(() => {
    if (!homeTeamObj || !awayTeamObj) return null
    const base = baselines[homeTeamObj.league] || baselines.NHL
    return evaluateHockeyMatchup(homeTeamObj, awayTeamObj, base, { homeB2b, awayB2b })
  }, [homeTeamObj, awayTeamObj, baselines, homeB2b, awayB2b])

  const edges = useMemo(() => {
    if (!projection || !homeTeamObj || !awayTeamObj) return []
    const out = []
    const hNm = homeTeamObj.team_name || homeTeamObj.team
    const aNm = awayTeamObj.team_name || awayTeamObj.team
    const add = (label, prob, raw) => {
      const dec = parseOddsToDecimal(raw)
      if (!dec || prob == null) return
      const res = calcHockeyEv(prob, dec)
      if (res) out.push({ label, ...res })
    }
    add(`ML ${hNm} (Incl. OT)`, projection.p_home_win, oddsMlHome)
    add(`ML ${aNm} (Incl. OT)`, projection.p_away_win, oddsMlAway)
    add(`60m Reg ${hNm}`, projection.reg_60m.home, oddsRegHome)
    add('60m Reg Draw', projection.reg_60m.draw, oddsRegDraw)
    add(`60m Reg ${aNm}`, projection.reg_60m.away, oddsRegAway)

    if (plLine === '-1.5') {
      add(`${hNm} -1.5`, projection.puckline['home_-1.5'], oddsPlHome)
      add(`${aNm} +1.5`, projection.puckline['away_+1.5'], oddsPlAway)
    } else if (plLine === '+1.5') {
      add(`${hNm} +1.5`, projection.puckline['home_+1.5'], oddsPlHome)
      add(`${aNm} -1.5`, projection.puckline['away_-1.5'], oddsPlAway)
    } else if (plLine === '-2.5') {
      add(`${hNm} -2.5`, projection.puckline['home_-2.5'], oddsPlHome)
      add(`${aNm} +2.5`, 1 - projection.puckline['home_-2.5'], oddsPlAway)
    } else if (plLine === '+2.5') {
      add(`${hNm} +2.5`, 1 - projection.puckline['away_-2.5'], oddsPlHome)
      add(`${aNm} -2.5`, projection.puckline['away_-2.5'], oddsPlAway)
    }

    const ouTot = lookupHockeyTotalProb(projection.totals_ou, totLine)
    if (ouTot) {
      add(`Total Over ${totLine}`, ouTot.over, oddsTotOver)
      add(`Total Under ${totLine}`, ouTot.under, oddsTotUnder)
    }

    const ouP1 = lookupOuProb(projection.p1_ou, p1Line)
    if (ouP1) {
      add(`1st Period Over ${p1Line}`, ouP1.over, oddsP1Over)
      add(`1st Period Under ${p1Line}`, ouP1.under, oddsP1Under)
    }

    const ttBucket = projection.team_totals_ou?.[ttSettlement] || projection.team_totals_ou?.incl_ot
    const ttTag = ttSettlement === 'reg_60m' ? '60m' : 'Incl. OT'
    const ttH = lookupOuProb(ttBucket?.home, homeTtLine)
    if (ttH) {
      add(`${hNm} TT Over ${homeTtLine} (${ttTag})`, ttH.over, oddsHomeTtOver)
      add(`${hNm} TT Under ${homeTtLine} (${ttTag})`, ttH.under, oddsHomeTtUnder)
    }
    const ttA = lookupOuProb(ttBucket?.away, awayTtLine)
    if (ttA) {
      add(`${aNm} TT Over ${awayTtLine} (${ttTag})`, ttA.over, oddsAwayTtOver)
      add(`${aNm} TT Under ${awayTtLine} (${ttTag})`, ttA.under, oddsAwayTtUnder)
    }

    add('BTTS 2+ Yes', projection.btts_2plus, oddsBttsYes)
    add('BTTS 2+ No', 1 - projection.btts_2plus, oddsBttsNo)
    return out.sort((a, b) => b.evPct - a.evPct)
  }, [
    projection, homeTeamObj, awayTeamObj,
    oddsMlHome, oddsMlAway, oddsRegHome, oddsRegDraw, oddsRegAway,
    plLine, oddsPlHome, oddsPlAway, totLine, oddsTotOver, oddsTotUnder,
    ttSettlement, homeTtLine, oddsHomeTtOver, oddsHomeTtUnder,
    awayTtLine, oddsAwayTtOver, oddsAwayTtUnder,
    p1Line, oddsP1Over, oddsP1Under, oddsBttsYes, oddsBttsNo,
  ])

  const loadMatchIntoCalculator = (m) => {
    setCalcLeague(m.league)
    setHomeKey(`${m.league}::${m.home_team}`)
    setAwayKey(`${m.league}::${m.away_team}`)
    setHomeB2b(Boolean(m.profiles?.home?.is_b2b))
    setAwayB2b(Boolean(m.profiles?.away?.is_b2b))

    const o = m.market_odds
    setOddsMlHome(o?.ml_home_odd ? String(o.ml_home_odd) : '')
    setOddsMlAway(o?.ml_away_odd ? String(o.ml_away_odd) : '')
    setOddsRegHome(o?.reg_home_odd ? String(o.reg_home_odd) : '')
    setOddsRegDraw(o?.reg_draw_odd ? String(o.reg_draw_odd) : '')
    setOddsRegAway(o?.reg_away_odd ? String(o.reg_away_odd) : '')
    if (o?.puckline_home != null && [-2.5, -1.5, 1.5, 2.5].includes(Number(o.puckline_home))) {
      const pNum = Number(o.puckline_home)
      setPlLine(pNum > 0 ? `+${pNum.toFixed(1)}` : pNum.toFixed(1))
      setOddsPlHome(o.puckline_home_odd ? String(o.puckline_home_odd) : '')
      setOddsPlAway(o.puckline_away_odd ? String(o.puckline_away_odd) : '')
    } else {
      setPlLine('-1.5')
      setOddsPlHome('')
      setOddsPlAway('')
    }

    const manTot = m.market_total ?? o?.total_line
    if (manTot != null) {
      setTotLine(Number(manTot).toFixed(1))
      setOddsTotOver(o?.total_over_odd ? String(o.total_over_odd) : (m.odds_over ? String(m.odds_over) : ''))
      setOddsTotUnder(o?.total_under_odd ? String(o.total_under_odd) : (m.odds_under ? String(m.odds_under) : ''))
    } else {
      setTotLine(m.fair_lines?.total_goals || '5.5')
      setOddsTotOver('')
      setOddsTotUnder('')
    }

    if (o?.p1_total_line != null && o?.p1_over_odd != null && o?.p1_under_odd != null) {
      setP1Line(Number(o.p1_total_line).toFixed(1))
      setOddsP1Over(String(o.p1_over_odd))
      setOddsP1Under(String(o.p1_under_odd))
    } else {
      setP1Line(m.fair_lines?.p1_total || '1.5')
      setOddsP1Over('')
      setOddsP1Under('')
    }

    const ttBucket = m.team_totals_ou?.[ttSettlement] || m.team_totals_ou?.incl_ot
    const ttFairSrc = ttSettlement === 'reg_60m' ? m.fair_lines?.reg_60m : m.fair_lines
    const ttDisp = pickTeamTotalDisplay(ttBucket, ttFairSrc, manTot, o?.puckline_home ?? m.market_spread)
    setHomeTtLine(ttDisp?.home?.line || '2.5')
    setAwayTtLine(ttDisp?.away?.line || '2.5')
    setOddsHomeTtOver('')
    setOddsHomeTtUnder('')
    setOddsAwayTtOver('')
    setOddsAwayTtUnder('')
    setOddsBttsYes('')
    setOddsBttsNo('')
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
    <th
      className={`trank-th ${sortCol === col ? 'sorted' : ''}`}
      onClick={() => handleSort(col)}
      title={title}
    >
      {label}
      {sortCol === col && <span className="trank-arrow">{sortDir === 'desc' ? '▼' : '▲'}</span>}
    </th>
  )

  const upcomingDates = useMemo(
    () => [...new Set(upcomingMatches.map(m => m.match_date).filter(Boolean))],
    [upcomingMatches]
  )

  const availableLeagues = useMemo(() => {
    const present = new Set([
      ...teams.map(t => t.league),
      ...upcomingMatches.map(m => m.league),
      ...recentMatches.map(m => m.league),
    ].filter(Boolean))
    const ordered = LEAGUE_ORDER.filter(lg => present.has(lg))
    for (const lg of [...present].sort()) {
      if (!ordered.includes(lg)) ordered.push(lg)
    }
    return ordered
  }, [teams, upcomingMatches, recentMatches])

  const filteredRankings = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = teams.filter(t => {
      if (!matchesRegion(t.league, regionFilter)) return false
      if (leagueFilter !== 'ALL' && t.league !== leagueFilter) return false
      if ((t.matches_played || 0) < minMatches) return false
      if (q && !(t.team_name || '').toLowerCase().includes(q) && !t.team.toLowerCase().includes(q)) return false
      return true
    })
    rows.sort((a, b) => {
      const av = colVal(a, sortCol)
      const bv = colVal(b, sortCol)
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const cmp = typeof av === 'string' ? av.localeCompare(bv) : (av - bv)
      return sortDir === 'asc' ? cmp : -cmp
    })
    return rows
  }, [teams, regionFilter, leagueFilter, minMatches, search, sortCol, sortDir])

  function colVal(row, col) {
    if (col === 'goalie_gsax') return row.default_goalie?.gsax_per_60 ?? null
    if (col === 'goalie_sv') return row.default_goalie?.save_pct ?? null
    return row[col]
  }

  if (loading) {
    return <div className="loading">Loading Global Hockey Engine…</div>
  }

  if (!rankingsPayload || teams.length === 0) {
    return (
      <div className="empty-state">
        <p>Hockey H-Index data not synced yet. Run <code>python hockey/run_hockey_daily.py</code> to generate data.</p>
      </div>
    )
  }

  const effectiveSource = (boardSource === 'upcoming' && upcomingMatches.length > 0) ? 'upcoming' : 'recent'
  const rawBoard = (effectiveSource === 'upcoming' ? upcomingMatches : recentMatches).filter(
    m => matchesRegion(m.league, regionFilter) && (leagueFilter === 'ALL' || m.league === leagueFilter)
  )

  const boardMatchesToShow = rawBoard.filter(m => {
    if (effectiveSource === 'upcoming' && dateFilter !== 'all' && m.match_date !== dateFilter) return false
    if (strongOnly && m.alignment !== 'STRONG') return false
    if (boardFilter === 'o35') {
      return (m.totals_ou?.['3.5']?.over ?? 0) >= 0.85
    }
    if (boardFilter === 'o45') {
      return (m.totals_ou?.['4.5']?.over ?? 0) >= 0.78
    }
    if (boardFilter === 'btts2') {
      return (m.btts_2plus ?? 0) >= 0.60
    }
    if (boardFilter === 'dog_p15') {
      const pl = m.puckline || {}
      const dogProb = (m.p_home_win ?? 0.5) < 0.5 ? (pl['home_+1.5'] ?? 0) : (pl['away_+1.5'] ?? 0)
      return dogProb >= 0.65
    }
    if (boardFilter === 'fav_m15') {
      const pl = m.puckline || {}
      const favProb = (m.p_home_win ?? 0.5) >= 0.5 ? (pl['home_-1.5'] ?? 0) : (pl['away_-1.5'] ?? 0)
      return favProb >= 0.40
    }
    if (boardFilter === 'dc76') {
      const reg = m.reg_60m || {}
      const dcMax = Math.max((reg.home ?? 0) + (reg.draw ?? 0), (reg.away ?? 0) + (reg.draw ?? 0))
      return dcMax >= 0.76
    }
    if (boardFilter === 'p1_15') {
      const p1 = m.p1_ou?.['1.5']
      return p1 && Math.max(p1.over ?? 0, p1.under ?? 0) >= 0.58
    }
    if (boardFilter === 'tt_o15') {
      const tt = m.team_totals_ou?.[ttSettlement] || m.team_totals_ou?.incl_ot
      return tt && Math.max(tt.home?.['1.5']?.over ?? 0, tt.away?.['1.5']?.over ?? 0) >= 0.85
    }
    if (boardFilter === 'tt_o25') {
      const tt = m.team_totals_ou?.[ttSettlement] || m.team_totals_ou?.incl_ot
      return tt && Math.max(tt.home?.['2.5']?.over ?? 0, tt.away?.['2.5']?.over ?? 0) >= 0.65
    }
    if (boardFilter === 'tt_u25') {
      const tt = m.team_totals_ou?.[ttSettlement] || m.team_totals_ou?.incl_ot
      return tt && Math.max(tt.home?.['2.5']?.under ?? 0, tt.away?.['2.5']?.under ?? 0) >= 0.60
    }
    if (boardFilter === 'tt_u35') {
      const tt = m.team_totals_ou?.[ttSettlement] || m.team_totals_ou?.incl_ot
      return tt && Math.max(tt.home?.['3.5']?.under ?? 0, tt.away?.['3.5']?.under ?? 0) >= 0.80
    }
    return true
  })

  return (
    <div className="trank-wrapper">
      {/* Header Card */}
      <div className="trank-header-card">
        <div className="trank-title-block">
          <h2>Blowrout H-Index — Global Ice Hockey Engine</h2>
          <p>
            {rankingsPayload.total_matches_indexed?.toLocaleString()} NA &amp; European games indexed through {rankingsPayload.latest_match_date} ·{' '}
            {teams.length} teams across {availableLeagues.length} leagues · Bivariate Pace Poisson + Period Monte Carlo
          </p>
        </div>

        <div className="trank-tabs">
          <button
            className={`trank-tab ${subTab === 'boards' ? 'active' : ''}`}
            onClick={() => setSubTab('boards')}
          >
            {upcomingMatches.length > 0 ? `Upcoming Slate (${upcomingMatches.length})` : `Latest Graded (${recentMatches.length})`}
          </button>
          <button
            className={`trank-tab ${subTab === 'calculator' ? 'active' : ''}`}
            onClick={() => setSubTab('calculator')}
          >
            Matchup &amp; EV Calculator
          </button>
          <button
            className={`trank-tab ${subTab === 'power' ? 'active' : ''}`}
            onClick={() => setSubTab('power')}
          >
            H-Index Power Rankings
          </button>
        </div>
      </div>

      {/* Shared Region & League Selector */}
      {subTab !== 'calculator' && (
        <div className="trank-filters" style={{ marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
          {REGION_TABS.map(rt => (
            <button
              key={rt.id}
              className={`trank-tab ${regionFilter === rt.id ? 'active' : ''}`}
              onClick={() => {
                setRegionFilter(rt.id)
                if (leagueFilter !== 'ALL' && !matchesRegion(leagueFilter, rt.id)) {
                  setLeagueFilter('ALL')
                }
              }}
            >
              {rt.label}
            </button>
          ))}
          <select
            className="control-select"
            value={leagueFilter}
            onChange={e => setLeagueFilter(e.target.value)}
            title="Filter specific league"
          >
            <option value="ALL">
              All Leagues ({availableLeagues.filter(lg => matchesRegion(lg, regionFilter)).length})
            </option>
            {availableLeagues
              .filter(lg => matchesRegion(lg, regionFilter))
              .map(lg => (
                <option key={lg} value={lg}>
                  {LEAGUE_LABELS[lg] || lg}
                </option>
              ))}
          </select>
        </div>
      )}

      {/* TAB 1: UPCOMING SLATE / LATEST GRADED */}
      {subTab === 'boards' && (
        <>
          <div className="trank-header-card">
            <div className="trank-title-block">
              <h2>
                {effectiveSource === 'upcoming'
                  ? `Upcoming Fixtures (${boardMatchesToShow.length})`
                  : `Latest Graded Slate (${(gradeSummary.dates || []).join(', ')})`}
              </h2>
              {effectiveSource === 'upcoming' ? (
                <p>
                  Includes Reg 60m (3-Way), Incl. OT Moneyline, Puckline ±1.5, Totals O/U, Individual Team Totals (Incl. OT &amp; 60m), 1P O/U 1.5, and BTTS 2+
                </p>
              ) : (
                gradeSummary.evaluated > 0 && (() => {
                  const isReg = ttSettlement === 'reg_60m'
                  const ttO15Pct = isReg ? gradeSummary.tt_reg_o15_85_accuracy_pct : gradeSummary.tt_o15_85_accuracy_pct
                  const ttO15N = isReg ? gradeSummary.tt_reg_o15_85_n : gradeSummary.tt_o15_85_n
                  const ttO25Pct = isReg ? gradeSummary.tt_reg_o25_65_accuracy_pct : gradeSummary.tt_o25_65_accuracy_pct
                  const ttO25N = isReg ? gradeSummary.tt_reg_o25_65_n : gradeSummary.tt_o25_65_n
                  const ttU25Pct = isReg ? gradeSummary.tt_reg_u25_60_accuracy_pct : gradeSummary.tt_u25_60_accuracy_pct
                  const ttU25N = isReg ? gradeSummary.tt_reg_u25_60_n : gradeSummary.tt_u25_60_n
                  const ttU35Pct = isReg ? gradeSummary.tt_reg_u35_80_accuracy_pct : gradeSummary.tt_u35_80_accuracy_pct
                  const ttU35N = isReg ? gradeSummary.tt_reg_u35_80_n : gradeSummary.tt_u35_80_n
                  const ttLabel = isReg ? '60m' : 'OT'
                  return (
                    <p>
                      Zero-Lookahead Verification ({gradeSummary.evaluated} games): ML <b>{gradeSummary.ml_accuracy_pct}%</b>
                      {gradeSummary.strong_n > 0 && ` · STRONG ${gradeSummary.strong_correct}/${gradeSummary.strong_n} (${gradeSummary.strong_accuracy_pct}%)`}
                      {ttO15Pct != null && ` · TT O1.5 ≥85% (${ttLabel}): ${ttO15Pct}% (${ttO15N})`}
                      {gradeSummary.o35_85_accuracy_pct != null && ` · O3.5 ≥85%: ${gradeSummary.o35_85_accuracy_pct}% (${gradeSummary.o35_85_n})`}
                      {ttU35Pct != null && ` · TT U3.5 ≥80% (${ttLabel}): ${ttU35Pct}% (${ttU35N})`}
                      {gradeSummary.dc_76_accuracy_pct != null && ` · 60m DC ≥76%: ${gradeSummary.dc_76_accuracy_pct}% (${gradeSummary.dc_76_n})`}
                      {gradeSummary.o45_78_accuracy_pct != null && ` · O4.5 ≥78%: ${gradeSummary.o45_78_accuracy_pct}% (${gradeSummary.o45_78_n})`}
                      {ttO25Pct != null && ` · TT O2.5 ≥65% (${ttLabel}): ${ttO25Pct}% (${ttO25N})`}
                      {ttU25Pct != null && ` · TT U2.5 ≥60% (${ttLabel}): ${ttU25Pct}% (${ttU25N})`}
                      {gradeSummary.btts2_60_accuracy_pct != null && ` · BTTS 2+ ≥60%: ${gradeSummary.btts2_60_accuracy_pct}% (${gradeSummary.btts2_60_n})`}
                      {gradeSummary.p1_15_accuracy_pct != null && ` · 1P O/U 1.5: ${gradeSummary.p1_15_accuracy_pct}%`}
                    </p>
                  )
                })()
              )}
            </div>

            <div className="trank-filters" style={{ flexWrap: 'wrap', gap: 6 }}>
              {upcomingMatches.length > 0 && (
                <>
                  <button
                    className={`trank-tab ${effectiveSource === 'upcoming' ? 'active' : ''}`}
                    onClick={() => setBoardSource('upcoming')}
                  >
                    Upcoming ({upcomingMatches.filter(m => matchesRegion(m.league, regionFilter) && (leagueFilter === 'ALL' || m.league === leagueFilter)).length})
                  </button>
                  <button
                    className={`trank-tab ${effectiveSource === 'recent' ? 'active' : ''}`}
                    onClick={() => setBoardSource('recent')}
                  >
                    Latest Graded ({recentMatches.filter(m => matchesRegion(m.league, regionFilter) && (leagueFilter === 'ALL' || m.league === leagueFilter)).length})
                  </button>
                </>
              )}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '0 4px' }} title="Team Total Settlement Rule (Board + Calculator)">
                <span className="trank-subpct" style={{ marginRight: 2 }}>TT:</span>
                <button
                  className={`trank-tab ${ttSettlement === 'incl_ot' ? 'active' : ''}`}
                  style={{ padding: '4px 8px' }}
                  onClick={() => setTtSettlement('incl_ot')}
                  title="Individual Team Totals Including OT & Shootout"
                >
                  Incl. OT
                </button>
                <button
                  className={`trank-tab ${ttSettlement === 'reg_60m' ? 'active' : ''}`}
                  style={{ padding: '4px 8px' }}
                  onClick={() => setTtSettlement('reg_60m')}
                  title="Individual Team Totals 60m Regulation Only (No OT)"
                >
                  60m Reg
                </button>
              </span>
              {effectiveSource === 'upcoming' && upcomingDates.length > 1 && (
                <select className="control-select" value={dateFilter} onChange={e => setDateFilter(e.target.value)}>
                  <option value="all">All Dates ({rawBoard.length})</option>
                  {upcomingDates.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              )}
              <button
                className={`trank-tab ${strongOnly ? 'active' : ''}`}
                onClick={() => setStrongOnly(prev => !prev)}
                title="Combinable filter: stack STRONG side conviction with any market below (OOS: 68.4% ML)"
              >
                STRONG Only ({rawBoard.filter(m => m.alignment === 'STRONG').length})
              </button>
              <button className={`trank-tab ${boardFilter === 'all' ? 'active' : ''}`} onClick={() => setBoardFilter('all')}>
                All Markets ({strongOnly ? rawBoard.filter(m => m.alignment === 'STRONG').length : rawBoard.length})
              </button>
              {BOARD_MARKET_FILTERS.map(([id, label, tip]) => (
                <button
                  key={id}
                  className={`trank-tab ${boardFilter === id ? 'active' : ''}`}
                  onClick={() => setBoardFilter(id)}
                  title={tip}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <th className="trank-th">League / Time</th>
                  <th className="trank-th">Matchup (Away @ Home)</th>
                  <th className="trank-th" title="Incl. OT/SO Consensus Moneyline Probability & Fair Odds">ML Fair</th>
                  <th className="trank-th" title="Regulation 60m 3-Way (Away / Draw / Home)">60m Reg (2-X-1)</th>
                  <th className="trank-th" title="Expected Final Score & Match Total Goals">Exp Goals</th>
                  <th className="trank-th" title="Totals Over/Under 3.5 / 4.5 / 5.5 / U6.5 Probabilities">Totals O/U</th>
                  <th className="trank-th" title={`Individual Team Totals (${ttSettlement === 'reg_60m' ? '60m Reg — No OT' : 'Incl. OT'}): Away & Home ${boardFilter === 'tt_o15' ? 'O1.5' : (boardFilter === 'tt_u25' ? 'U2.5' : 'O2.5')} / U3.5`}>
                    Indiv. Totals ({ttSettlement === 'reg_60m' ? '60m' : 'OT'})
                  </th>
                  <th className="trank-th" title="Puckline -1.5 / +1.5 Cover Probabilities">Puckline ±1.5</th>
                  <th className="trank-th" title="1st Period O/U 1.5 & Both Teams Score 2+">1P / BTTS 2+</th>
                  <th className="trank-th">Tier</th>
                  <th className="trank-th">Book / Result</th>
                </tr>
              </thead>
              <tbody>
                {boardMatchesToShow.map((m) => {
                  const act = m.actual
                  const hp = m.profiles?.home
                  const ap = m.profiles?.away
                  const reg = m.reg_60m || {}
                  const o35 = m.totals_ou?.['3.5'] || {}
                  const o45 = m.totals_ou?.['4.5'] || {}
                  const o55 = m.totals_ou?.['5.5'] || {}
                  const o65 = m.totals_ou?.['6.5'] || {}
                  const ttSel = m.team_totals_ou?.[ttSettlement] || m.team_totals_ou?.incl_ot || {}
                  const pl = m.puckline || {}
                  const p1 = m.p1_ou?.['1.5'] || {}
                  const mkt = m.market_odds
                  const dcAway = (reg.away ?? 0) + (reg.draw ?? 0)
                  const dcHome = (reg.home ?? 0) + (reg.draw ?? 0)
                  const dcBest = Math.max(dcAway, dcHome)
                  const dcLabel = dcHome >= dcAway ? '1X' : 'X2'

                  return (
                    <tr key={m.match_id} className="trank-row">
                      <td className="trank-td trank-mono" style={{ textAlign: 'left' }}>
                        <div className="trank-bold" style={{ color: 'var(--text-header)' }}>
                          <span className="trank-tier-pill trank-tier-b" style={{ marginRight: 5 }}>{m.league}</span>
                          {m.match_date}
                        </div>
                        <div className="trank-league-sub">
                          {formatUtcShort(m.start_time_utc) || m.status}
                        </div>
                      </td>
                      <td className="trank-td trank-team-cell">
                        <div className="trank-team-name">
                          <span style={m.pick_side === 'away' ? { color: '#38bdf8' } : {}}>{m.away_name}</span>
                          {ap?.is_b2b && <span className="trank-tier-pill" style={{ marginLeft: 4, background: 'rgba(234,179,8,0.16)', color: '#eab308' }}>B2B</span>}
                          {' @ '}
                          <span style={m.pick_side === 'home' ? { color: '#38bdf8' } : {}}>{m.home_name}</span>
                          {hp?.is_b2b && <span className="trank-tier-pill" style={{ marginLeft: 4, background: 'rgba(234,179,8,0.16)', color: '#eab308' }}>B2B</span>}
                        </div>
                        <div className="trank-league-sub">
                          Elo: {ap?.elo?.toFixed(0)} vs {hp?.elo?.toFixed(0)} ·
                          G: {ap?.goalie ? `${ap.goalie.name} (${ap.goalie.save_pct}%)` : '—'} / {hp?.goalie ? `${hp.goalie.name} (${hp.goalie.save_pct}%)` : '—'}
                        </div>
                      </td>
                      <td className="trank-td trank-mono trank-bold">
                        <div>
                          <span style={m.pick_side === 'away' ? { color: '#38bdf8' } : {}}>{(m.p_away_win * 100).toFixed(1)}%</span>
                          {' / '}
                          <span style={m.pick_side === 'home' ? { color: '#38bdf8' } : {}}>{(m.p_home_win * 100).toFixed(1)}%</span>
                        </div>
                        <div className="trank-subpct">{m.fair_odds_away.toFixed(2)} / {m.fair_odds_home.toFixed(2)}</div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>{(reg.away * 100).toFixed(0)}% / {(reg.draw * 100).toFixed(0)}% / {(reg.home * 100).toFixed(0)}%</div>
                        <div className="trank-subpct">
                          Draw {reg.fair_odds_draw?.toFixed(2)} · <span className={dcBest >= 0.76 ? 'trank-pos-hi trank-bold' : ''}>{dcLabel} {(dcBest * 100).toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div className="trank-bold">{m.expected_total_goals.toFixed(2)}</div>
                        <div className="trank-subpct">{m.expected_away_goals.toFixed(2)} - {m.expected_home_goals.toFixed(2)}</div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          O3.5 <span className={(o35.over ?? 0) >= 0.85 ? 'trank-pos-hi trank-bold' : ''}>{o35.over != null ? `${(o35.over * 100).toFixed(0)}%` : '—'}</span>
                          {' · '}
                          O4.5 <span className={(o45.over ?? 0) >= 0.78 ? 'trank-pos-hi trank-bold' : ''}>{(o45.over * 100).toFixed(0)}%</span>
                        </div>
                        <div className="trank-subpct">
                          5.5: O {(o55.over * 100).toFixed(0)}% · U6.5 {(o65.under * 100).toFixed(0)}%
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        {ttSel.away?.['2.5'] && ttSel.home?.['2.5'] ? (
                          <>
                            {[
                              ['A', ttSel.away, undefined],
                              ['H', ttSel.home, 'trank-subpct'],
                            ].map(([tag, sideTt, rowCls]) => {
                              const primaryMode = boardFilter === 'tt_o15' ? 'O1.5' : (boardFilter === 'tt_u25' ? 'U2.5' : 'O2.5')
                              const primaryProb = boardFilter === 'tt_o15'
                                ? (sideTt['1.5']?.over ?? 0)
                                : (boardFilter === 'tt_u25' ? sideTt['2.5'].under : sideTt['2.5'].over)
                              const primaryHit = primaryProb >= (boardFilter === 'tt_o15' ? 0.85 : (boardFilter === 'tt_u25' ? 0.60 : 0.65))
                              const u35Prob = sideTt['3.5']?.under ?? 0
                              return (
                                <div key={tag} className={rowCls}>
                                  {tag}: <span className={primaryHit ? 'trank-pos-hi trank-bold' : ''}>{primaryMode} {(primaryProb * 100).toFixed(0)}%</span>
                                  {' · '}
                                  <span className={u35Prob >= 0.80 ? 'trank-pos-hi trank-bold' : ''}>U3.5 {(u35Prob * 100).toFixed(0)}%</span>
                                </div>
                              )
                            })}
                          </>
                        ) : '—'}
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          <span className={(m.p_home_win >= 0.5 && (pl['home_-1.5'] ?? 0) >= 0.40) ? 'trank-pos-hi trank-bold' : ''}>
                            H-1.5: {(pl['home_-1.5'] * 100).toFixed(0)}%
                          </span>
                          {' · '}
                          <span className={(m.p_home_win >= 0.5 && (pl['away_+1.5'] ?? 0) >= 0.65) ? 'trank-pos-hi trank-bold' : ''}>
                            A+1.5: {(pl['away_+1.5'] * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="trank-subpct">
                          <span className={(m.p_away_win > 0.5 && (pl['away_-1.5'] ?? 0) >= 0.40) ? 'trank-pos-hi trank-bold' : ''}>
                            A-1.5: {(pl['away_-1.5'] * 100).toFixed(0)}%
                          </span>
                          {' · '}
                          <span className={(m.p_away_win > 0.5 && (pl['home_+1.5'] ?? 0) >= 0.65) ? 'trank-pos-hi trank-bold' : ''}>
                            H+1.5: {(pl['home_+1.5'] * 100).toFixed(0)}%
                          </span>
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>1P O1.5: {(p1.over * 100).toFixed(0)}%</div>
                        <div className="trank-subpct">
                          BTTS 2+: <span className={(m.btts_2plus ?? 0) >= 0.60 ? 'trank-pos-hi trank-bold' : ''}>{(m.btts_2plus * 100).toFixed(0)}%</span>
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
                              {act.away_goals}-{act.home_goals} {act.outcome_type !== 'REG' ? act.outcome_type : ''} {act.ml_correct ? '✓' : '✗'}
                            </div>
                            <div className="trank-subpct">1P: {act.p1_total} · Tot: {act.total_goals}</div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'center' }}>
                            {m.top_play && Number(m.top_play.ev_pct) >= 2.5 && (
                              <span className="trank-tier-pill trank-tier-s" style={{ fontSize: 10 }}>
                                +{Number(m.top_play.ev_pct).toFixed(1)}% {m.top_play.market} @{m.top_play.book_odd}
                              </span>
                            )}
                            {(mkt?.total_line || mkt?.ml_home_odd || mkt?.reg_home_odd || mkt?.p1_total_line) && (
                              <span className="trank-subpct">
                                {mkt.total_line ? `O/U ${mkt.total_line}` : 'Odds'}
                                {mkt.p1_total_line ? ` · 1P ${mkt.p1_total_line}` : ''}
                                {mkt.ml_away_odd && mkt.ml_home_odd
                                  ? ` · ML ${mkt.ml_away_odd}/${mkt.ml_home_odd}`
                                  : (mkt.reg_away_odd && mkt.reg_home_odd ? ` · Reg ${mkt.reg_away_odd}/${mkt.reg_home_odd}` : '')}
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
      {subTab === 'calculator' && projection && homeTeamObj && awayTeamObj && (
        <div className="darts-calc-grid">
          <div className="darts-card">
            <div className="darts-card-title">Matchup Setup &amp; Pre-Game Profile</div>
            <div className="darts-selectors" style={{ gridTemplateColumns: '0.8fr 1.2fr auto 1.2fr' }}>
              <div className="darts-field">
                <label>League</label>
                <select
                  className="control-select"
                  value={calcLeague}
                  onChange={e => {
                    const lg = e.target.value
                    setCalcLeague(lg)
                    const p = teamsByLeague[lg] || []
                    if (p.length >= 2) {
                      setHomeKey(`${lg}::${p[0].team}`)
                      setAwayKey(`${lg}::${p[1].team}`)
                    }
                  }}
                >
                  {availableLeagues.filter(lg => (teamsByLeague[lg] || []).length >= 2).map(lg => (
                    <option key={lg} value={lg}>{LEAGUE_LABELS[lg] || lg}</option>
                  ))}
                </select>
              </div>
              <div className="darts-field">
                <label>Home Team</label>
                <select className="control-select" value={`${homeTeamObj.league}::${homeTeamObj.team}`} onChange={e => setHomeKey(e.target.value)}>
                  {leaguePool.map(t => (
                    <option key={`${t.league}::${t.team}`} value={`${t.league}::${t.team}`}>
                      {t.league_rank ? `#${t.league_rank}` : ''} {t.team_name || t.team} ({t.h_index.toFixed(1)})
                    </option>
                  ))}
                </select>
              </div>
              <button
                className="control-btn"
                title="Swap Teams"
                style={{ alignSelf: 'flex-end', height: 34 }}
                onClick={() => {
                  const hk = `${homeTeamObj.league}::${homeTeamObj.team}`
                  const ak = `${awayTeamObj.league}::${awayTeamObj.team}`
                  setHomeKey(ak)
                  setAwayKey(hk)
                  setHomeB2b(awayB2b)
                  setAwayB2b(homeB2b)
                }}
              >
                ⇄
              </button>
              <div className="darts-field">
                <label>Away Team</label>
                <select className="control-select" value={`${awayTeamObj.league}::${awayTeamObj.team}`} onChange={e => setAwayKey(e.target.value)}>
                  {leaguePool.map(t => (
                    <option key={`${t.league}::${t.team}`} value={`${t.league}::${t.team}`}>
                      {t.league_rank ? `#${t.league_rank}` : ''} {t.team_name || t.team} ({t.h_index.toFixed(1)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="trank-filters" style={{ marginTop: 2 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={homeB2b} onChange={e => setHomeB2b(e.target.checked)} />
                Home Back-to-Back (0d rest)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={awayB2b} onChange={e => setAwayB2b(e.target.checked)} />
                Away Back-to-Back (0d rest)
              </label>
            </div>

            <table className="trank-table" style={{ marginTop: 6 }}>
              <thead>
                <tr>
                  <th className="trank-th">Metric</th>
                  <th className="trank-th">{homeTeamObj.team_name || homeTeamObj.team}</th>
                  <th className="trank-th">{awayTeamObj.team_name || awayTeamObj.team}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['H-Index / League Rank', `${homeTeamObj.h_index.toFixed(1)} (${homeTeamObj.league_rank ? `#${homeTeamObj.league_rank}` : '—'})`, `${awayTeamObj.h_index.toFixed(1)} (${awayTeamObj.league_rank ? `#${awayTeamObj.league_rank}` : '—'})`],
                  ['Elo / Points%', `${homeTeamObj.elo.toFixed(0)} / ${homeTeamObj.pts_pct.toFixed(1)}%`, `${awayTeamObj.elo.toFixed(0)} / ${awayTeamObj.pts_pct.toFixed(1)}%`],
                  ['Reg Offense / Defense (60m)', `${homeTeamObj.att_reg.toFixed(2)} / ${homeTeamObj.def_reg.toFixed(2)}`, `${awayTeamObj.att_reg.toFixed(2)} / ${awayTeamObj.def_reg.toFixed(2)}`],
                  ['xGF / xGA (Shot-Adj)', `${homeTeamObj.xgf_rate.toFixed(2)} / ${homeTeamObj.xga_rate.toFixed(2)}`, `${awayTeamObj.xgf_rate.toFixed(2)} / ${awayTeamObj.xga_rate.toFixed(2)}`],
                  ['Shots Share / SOG For', `${homeTeamObj.shot_share.toFixed(1)}% (${homeTeamObj.sog_for.toFixed(1)})`, `${awayTeamObj.shot_share.toFixed(1)}% (${awayTeamObj.sog_for.toFixed(1)})`],
                  ['Special Teams (PP% / PK%)', `${homeTeamObj.pp_pct.toFixed(1)}% / ${homeTeamObj.pk_pct.toFixed(1)}%`, `${awayTeamObj.pp_pct.toFixed(1)}% / ${awayTeamObj.pk_pct.toFixed(1)}%`],
                  ['Probable Starter (SV% · GSAx)', homeTeamObj.default_goalie ? `${homeTeamObj.default_goalie.name} (${homeTeamObj.default_goalie.save_pct}% · ${homeTeamObj.default_goalie.gsax_per_60 >= 0 ? '+' : ''}${homeTeamObj.default_goalie.gsax_per_60.toFixed(2)})` : '—', awayTeamObj.default_goalie ? `${awayTeamObj.default_goalie.name} (${awayTeamObj.default_goalie.save_pct}% · ${awayTeamObj.default_goalie.gsax_per_60 >= 0 ? '+' : ''}${awayTeamObj.default_goalie.gsax_per_60.toFixed(2)})` : '—'],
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
                <div className="darts-kpi-lbl">{homeTeamObj.team} Fair ML</div>
                <div className="darts-kpi-val">{(projection.p_home_win * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds_home.toFixed(2)} ({decimalToAmerican(projection.fair_odds_home)})</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">{awayTeamObj.team} Fair ML</div>
                <div className="darts-kpi-val">{(projection.p_away_win * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds_away.toFixed(2)} ({decimalToAmerican(projection.fair_odds_away)})</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">60m Reg Draw</div>
                <div className="darts-kpi-val">{(projection.reg_60m.draw * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">H {(projection.reg_60m.home * 100).toFixed(0)}% / A {(projection.reg_60m.away * 100).toFixed(0)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected Total</div>
                <div className="darts-kpi-val">{projection.expected_total_goals.toFixed(2)}</div>
                <div className="darts-kpi-sub">
                  {projection.expected_home_goals.toFixed(2)} - {projection.expected_away_goals.toFixed(2)} · O {totLine}: {((lookupHockeyTotalProb(projection.totals_ou, totLine)?.over ?? 0) * 100).toFixed(1)}%
                </div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">1st Period Exp</div>
                <div className="darts-kpi-val">{projection.expected_p1_total.toFixed(2)}</div>
                <div className="darts-kpi-sub">O {p1Line}: {((lookupOuProb(projection.p1_ou, p1Line)?.over ?? 0) * 100).toFixed(1)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">BTTS 2+ Goals</div>
                <div className="darts-kpi-val">{(projection.btts_2plus * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">Fair {(1 / Math.max(projection.btts_2plus, 1e-4)).toFixed(2)}</div>
              </div>
              {(() => {
                const ttBucket = projection.team_totals_ou?.[ttSettlement] || projection.team_totals_ou?.incl_ot
                const hTt = lookupOuProb(ttBucket?.home, homeTtLine)
                const aTt = lookupOuProb(ttBucket?.away, awayTtLine)
                const tag = ttSettlement === 'reg_60m' ? '60m' : 'Incl. OT'
                return (
                  <>
                    <div className="darts-kpi">
                      <div className="darts-kpi-lbl">{awayTeamObj.team} TT {awayTtLine} ({tag})</div>
                      <div className="darts-kpi-val">{aTt ? `O ${(aTt.over * 100).toFixed(1)}%` : '—'}</div>
                      <div className="darts-kpi-sub">{aTt ? `U ${(aTt.under * 100).toFixed(1)}% · Fair O ${(1 / Math.max(aTt.over, 1e-4)).toFixed(2)}` : '—'}</div>
                    </div>
                    <div className="darts-kpi">
                      <div className="darts-kpi-lbl">{homeTeamObj.team} TT {homeTtLine} ({tag})</div>
                      <div className="darts-kpi-val">{hTt ? `O ${(hTt.over * 100).toFixed(1)}%` : '—'}</div>
                      <div className="darts-kpi-sub">{hTt ? `U ${(hTt.under * 100).toFixed(1)}% · Fair O ${(1 / Math.max(hTt.over, 1e-4)).toFixed(2)}` : '—'}</div>
                    </div>
                  </>
                )
              })()}
            </div>

            <div className="darts-scores-strip">
              <span className="darts-scores-lbl">Pucklines:</span>
              <span className="darts-score-pill">Home -1.5: <b>{(projection.puckline['home_-1.5'] * 100).toFixed(1)}%</b></span>
              <span className="darts-score-pill">Away +1.5: <b>{(projection.puckline['away_+1.5'] * 100).toFixed(1)}%</b></span>
              <span className="darts-score-pill">Away -1.5: <b>{(projection.puckline['away_-1.5'] * 100).toFixed(1)}%</b></span>
              <span className="darts-score-pill">Home +1.5: <b>{(projection.puckline['home_+1.5'] * 100).toFixed(1)}%</b></span>
            </div>
          </div>

          <div className="darts-card">
            <div className="darts-card-title">Sportsbook Fair-Odds &amp; EV Edge Scanner</div>
            <p className="darts-help">
              Enter decimal (e.g. <code>1.90</code>) or American (e.g. <code>-115</code>, <code>+145</code>) odds to compute EV% and Quarter-Kelly stake.
            </p>

            <div className="darts-odds-grid">
              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Moneyline (Incl. OT/SO)</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`${homeTeamObj.team} ML Odds`} value={oddsMlHome} onChange={e => setOddsMlHome(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayTeamObj.team} ML Odds`} value={oddsMlAway} onChange={e => setOddsMlAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">60m Regulation (3-Way 1-X-2)</div>
                <div className="darts-odds-row" style={{ gridTemplateColumns: '1fr 0.8fr 1fr' }}>
                  <input className="darts-input" placeholder={`${homeTeamObj.team} Reg`} value={oddsRegHome} onChange={e => setOddsRegHome(e.target.value)} />
                  <input className="darts-input" placeholder="Draw" value={oddsRegDraw} onChange={e => setOddsRegDraw(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayTeamObj.team} Reg`} value={oddsRegAway} onChange={e => setOddsRegAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Puckline (Home)
                  <select className="darts-mini-select" value={plLine} onChange={e => setPlLine(e.target.value)}>
                    <option value="-2.5">-2.5</option>
                    <option value="-1.5">-1.5</option>
                    <option value="+1.5">+1.5</option>
                    <option value="+2.5">+2.5</option>
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home ${plLine}`} value={oddsPlHome} onChange={e => setOddsPlHome(e.target.value)} />
                  <input className="darts-input" placeholder={`Away ${plLine.startsWith('-') ? `+${plLine.slice(1)}` : `-${plLine.slice(1)}`}`} value={oddsPlAway} onChange={e => setOddsPlAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total Goals O/U
                  <select className="darts-mini-select" value={totLine} onChange={e => setTotLine(e.target.value)}>
                    {[...new Set([totLine, ...TOTAL_LINE_OPTIONS])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${totLine}`} value={oddsTotOver} onChange={e => setOddsTotOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${totLine}`} value={oddsTotUnder} onChange={e => setOddsTotUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span>{awayTeamObj.team} Total O/U</span>
                  <select className="darts-mini-select" value={awayTtLine} onChange={e => setAwayTtLine(e.target.value)}>
                    {[...new Set([awayTtLine, ...TEAM_TOTAL_LINE_OPTIONS])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                  <span style={{ display: 'inline-flex', gap: 4, marginLeft: 'auto' }}>
                    <button
                      type="button"
                      className={`trank-tab ${ttSettlement === 'incl_ot' ? 'active' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      title="Includes OT & Shootout winning goal (DraftKings, Bet365, Pinnacle OT Team Total)"
                      onClick={() => setTtSettlement('incl_ot')}
                    >
                      Incl. OT
                    </button>
                    <button
                      type="button"
                      className={`trank-tab ${ttSettlement === 'reg_60m' ? 'active' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      title="60-Minute Regulation Only (Pinnacle/Marathon/Betano Total - Team)"
                      onClick={() => setTtSettlement('reg_60m')}
                    >
                      60m Reg
                    </button>
                  </span>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Away O ${awayTtLine}`} value={oddsAwayTtOver} onChange={e => setOddsAwayTtOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Away U ${awayTtLine}`} value={oddsAwayTtUnder} onChange={e => setOddsAwayTtUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {homeTeamObj.team} Total O/U ({ttSettlement === 'reg_60m' ? '60m Reg' : 'Incl. OT'})
                  <select className="darts-mini-select" value={homeTtLine} onChange={e => setHomeTtLine(e.target.value)}>
                    {[...new Set([homeTtLine, ...TEAM_TOTAL_LINE_OPTIONS])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home O ${homeTtLine}`} value={oddsHomeTtOver} onChange={e => setOddsHomeTtOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Home U ${homeTtLine}`} value={oddsHomeTtUnder} onChange={e => setOddsHomeTtUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  1st Period Goals O/U
                  <select className="darts-mini-select" value={p1Line} onChange={e => setP1Line(e.target.value)}>
                    {[...new Set([p1Line, ...P1_LINE_OPTIONS])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`1P Over ${p1Line}`} value={oddsP1Over} onChange={e => setOddsP1Over(e.target.value)} />
                  <input className="darts-input" placeholder={`1P Under ${p1Line}`} value={oddsP1Under} onChange={e => setOddsP1Under(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Both Teams Score 2+</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder="BTTS 2+ Yes" value={oddsBttsYes} onChange={e => setOddsBttsYes(e.target.value)} />
                  <input className="darts-input" placeholder="BTTS 2+ No" value={oddsBttsNo} onChange={e => setOddsBttsNo(e.target.value)} />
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
                  {TOTAL_LINE_OPTIONS.map(l => {
                    const v = projection.totals_ou[l]
                    return (
                      <div key={`tot-${l}`} className="darts-quick-row">
                        <span>Total {l}</span>
                        <span>O {(v.over_dnp * 100).toFixed(1)}% ({(1 / Math.max(v.over_dnp, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under_dnp * 100).toFixed(1)}% ({(1 / Math.max(v.under_dnp, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {P1_LINE_OPTIONS.map(l => {
                    const v = projection.p1_ou[l]
                    return (
                      <div key={`p1-${l}`} className="darts-quick-row">
                        <span>1P {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {(() => {
                    const ttBucket = projection.team_totals_ou?.[ttSettlement] || projection.team_totals_ou?.incl_ot
                    const tag = ttSettlement === 'reg_60m' ? '60m' : 'OT'
                    if (!ttBucket) return null
                    return [
                      ...TEAM_TOTAL_LINE_OPTIONS.map(l => ({ key: `a-${l}`, label: `${awayTeamObj.team} ${l} (${tag})`, v: ttBucket.away[l] })),
                      ...TEAM_TOTAL_LINE_OPTIONS.map(l => ({ key: `h-${l}`, label: `${homeTeamObj.team} ${l} (${tag})`, v: ttBucket.home[l] })),
                    ].map(row => (
                      <div key={row.key} className="darts-quick-row">
                        <span>{row.label}</span>
                        <span>O {(row.v.over * 100).toFixed(1)}% ({(1 / Math.max(row.v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(row.v.under * 100).toFixed(1)}% ({(1 / Math.max(row.v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    ))
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: H-INDEX POWER RANKINGS */}
      {subTab === 'power' && (
        <>
          <div className="trank-filters">
            <input
              type="text"
              className="trank-search"
              placeholder="Search team (e.g. Edmonton, Colorado, Frolunda, Tappara, Davos)..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <select className="control-select" value={minMatches} onChange={e => setMinMatches(Number(e.target.value))}>
              <option value={5}>Min 5 Games</option>
              <option value={15}>Min 15 Games</option>
              <option value={30}>Min 30 Games</option>
              <option value={60}>Min 60 Games</option>
            </select>
            <div className="trank-subpct" style={{ marginLeft: 'auto' }}>
              Click Set Home / Set Away to analyze any matchup
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <Th col="overall_rank" label="#" title="Overall H-Index Rank" />
                  <Th col="team_name" label="TEAM" title="Team Name & League" />
                  <Th col="matches_played" label="GP" title="Indexed Games Played" />
                  <Th col="h_index" label="H-INDEX" title="Composite Offense - Defense + Elo Strength" />
                  <Th col="elo" label="ELO" title="Zero-Lookahead Elo Rating" />
                  <Th col="pts_pct" label="PTS%" title="Season Points Percentage" />
                  <Th col="att_reg" label="ATT 60m" title="Venue-Neutral Regulation Scoring Rate" />
                  <Th col="def_reg" label="DEF 60m" title="Venue-Neutral Regulation Goals Allowed Rate" />
                  <Th col="xg_diff" label="xG DIFF" title="Expected Goals For minus Expected Goals Against / Game" />
                  <Th col="shot_share" label="SF%" title="Shots on Goal Share %" />
                  <Th col="pp_pct" label="PP%" title="Power Play Conversion %" />
                  <Th col="pk_pct" label="PK%" title="Penalty Kill %" />
                  <Th col="goalie_gsax" label="GSAx/60" title="Lead Goalie Zero-Lookahead Goals Saved Above Expected per 60m" />
                </tr>
              </thead>
              <tbody>
                {filteredRankings.map(t => (
                  <tr key={`${t.league}::${t.team}`} className="trank-row">
                    <td className="trank-td trank-rk">{t.overall_rank}</td>
                    <td className="trank-td trank-team-cell">
                      <div className="trank-team-name">
                        <span className="trank-tier-pill trank-tier-b" style={{ marginRight: 6 }}>{t.league}</span>
                        {t.team_name}
                      </div>
                      <div className="trank-league-sub">
                        <button
                          className="trank-tier-pill trank-tier-b"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => {
                            setCalcLeague(t.league)
                            setHomeKey(`${t.league}::${t.team}`)
                            setSubTab('calculator')
                          }}
                        >
                          Set Home
                        </button>
                        <button
                          className="trank-tier-pill trank-tier-a"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => {
                            setCalcLeague(t.league)
                            setAwayKey(`${t.league}::${t.team}`)
                            setSubTab('calculator')
                          }}
                        >
                          Set Away
                        </button>
                      </div>
                    </td>
                    <td className="trank-td trank-mono">{t.matches_played}</td>
                    <td className="trank-td trank-mono trank-bold" style={{ color: '#38bdf8' }}>{fmtNum(t.h_index, 1)}</td>
                    <td className="trank-td trank-mono trank-bold">{fmtNum(t.elo, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.pts_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.att_reg, 2)}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.def_reg, 2)}</td>
                    <td className={`trank-td trank-mono ${t.xg_diff >= 0.25 ? 'trank-pos-hi' : (t.xg_diff <= -0.25 ? 'trank-neg' : '')}`}>
                      {t.xg_diff >= 0 ? '+' : ''}{fmtNum(t.xg_diff, 2)}
                    </td>
                    <td className="trank-td trank-mono">{fmtNum(t.shot_share, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.pp_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.pk_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">
                      {t.default_goalie ? `${t.default_goalie.gsax_per_60 >= 0 ? '+' : ''}${t.default_goalie.gsax_per_60.toFixed(2)} (${t.default_goalie.name})` : '—'}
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
