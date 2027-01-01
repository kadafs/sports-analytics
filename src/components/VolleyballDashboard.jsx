import { useState, useEffect, useMemo } from 'react'
import { fetchSportRankings, fetchSportDaily } from '../api'
import {
  evaluateVolleyballMatchup,
  parseOddsToDecimal,
  decimalToAmerican,
  calcVolleyballEv,
  lookupOuProb,
  lookupHcpProb,
  pickBalancedOu,
  pickBalancedHcp,
  pickTeamTotalDisplay,
  TOTAL_POINT_LINES,
  POINT_HCP_SPREADS,
  S1_TOTAL_LINES,
  TEAM_POINT_LINES,
} from '../volleyballEngine'

const DEFAULT_ASC_COLS = new Set(['rank'])

const MEN_TIER_A = new Set([
  'ITALY_SUPERLEGA', 'POLAND_PLUSLIGA', 'TURKEY_EFELER', 'BRAZIL_SUPERLIGA',
  'FRANCE_LIGUE_A', 'GERMANY_BUNDESLIGA', 'JAPAN_SV', 'SOUTH_KOREA_V', 'CEV_CL', 'CEV_CUP',
])
const WOMEN_LEAGUES = new Set([
  'ITALY_A1_W', 'ITALY_A2_W', 'POLAND_TAURON_W', 'TURKEY_SULTANLAR_W',
  'BRAZIL_SUPERLIGA_W', 'FRANCE_LIGUE_A_W', 'GERMANY_BUNDESLIGA_W', 'JAPAN_SV_W',
  'SOUTH_KOREA_W', 'GREECE_A1_W', 'SPAIN_SUPERLIGA_W', 'USA_LOVB_W', 'USA_PVF_W',
  'CEV_CL_W', 'CEV_CUP_W',
])

const LEAGUE_ORDER = [
  'ITALY_SUPERLEGA', 'POLAND_PLUSLIGA', 'TURKEY_EFELER', 'BRAZIL_SUPERLIGA',
  'FRANCE_LIGUE_A', 'GERMANY_BUNDESLIGA', 'JAPAN_SV', 'SOUTH_KOREA_V',
  'ITALY_A2', 'GREECE_A1', 'SPAIN_SUPERLIGA', 'CEV_CL', 'CEV_CUP',
  'ITALY_A1_W', 'TURKEY_SULTANLAR_W', 'POLAND_TAURON_W', 'BRAZIL_SUPERLIGA_W',
  'FRANCE_LIGUE_A_W', 'GERMANY_BUNDESLIGA_W', 'JAPAN_SV_W', 'SOUTH_KOREA_W',
  'ITALY_A2_W', 'GREECE_A1_W', 'SPAIN_SUPERLIGA_W', 'USA_LOVB_W', 'USA_PVF_W',
  'CEV_CL_W', 'CEV_CUP_W',
]

const LEAGUE_LABELS = {
  ITALY_SUPERLEGA: 'Italy SuperLega',
  POLAND_PLUSLIGA: 'Poland PlusLiga',
  TURKEY_EFELER: 'Turkey Efeler Ligi',
  BRAZIL_SUPERLIGA: 'Brazil Superliga',
  FRANCE_LIGUE_A: 'France Ligue A',
  GERMANY_BUNDESLIGA: 'Germany Bundesliga',
  JAPAN_SV: 'Japan SV.League',
  SOUTH_KOREA_V: 'South Korea V-League',
  ITALY_A2: 'Italy Serie A2',
  GREECE_A1: 'Greece A1',
  SPAIN_SUPERLIGA: 'Spain Superliga',
  CEV_CL: 'CEV Champions League',
  CEV_CUP: 'CEV Cup',
  ITALY_A1_W: 'Italy Serie A1 (W)',
  ITALY_A2_W: 'Italy Serie A2 (W)',
  POLAND_TAURON_W: 'Poland TAURON Liga (W)',
  TURKEY_SULTANLAR_W: 'Turkey Sultanlar Ligi (W)',
  BRAZIL_SUPERLIGA_W: 'Brazil Superliga (W)',
  FRANCE_LIGUE_A_W: 'France Ligue A (W)',
  GERMANY_BUNDESLIGA_W: 'Germany Bundesliga (W)',
  JAPAN_SV_W: 'Japan SV.League (W)',
  SOUTH_KOREA_W: 'South Korea V-League (W)',
  GREECE_A1_W: 'Greece A1 (W)',
  SPAIN_SUPERLIGA_W: 'Spain Superliga (W)',
  USA_LOVB_W: 'USA LOVB Pro (W)',
  USA_PVF_W: 'USA PVF (W)',
  CEV_CL_W: 'CEV Champions League (W)',
  CEV_CUP_W: 'CEV Cup (W)',
}

const REGION_TABS = [
  { id: 'ALL', label: 'All Leagues' },
  { id: 'MEN_A', label: 'Men Tier A + CEV' },
  { id: 'MEN_B', label: 'Men Tier B' },
  { id: 'WOMEN', label: 'Women Global + USA' },
]

function matchesCategory(lg, gd, cat) {
  if (cat === 'ALL') return true
  const isW = gd === 'WOMEN' || lg.endsWith('_W') || WOMEN_LEAGUES.has(lg)
  if (cat === 'WOMEN') return isW
  if (cat === 'MEN_A') return !isW && MEN_TIER_A.has(lg)
  if (cat === 'MEN_B') return !isW && !MEN_TIER_A.has(lg)
  return true
}

const BOARD_MARKET_FILTERS = [
  ['pts65', 'Total Pts >=65%', 'OOS (N=6,547): 73.8% at 178.5 (78.4% >=70%) · Match Points O/U >= 65%'],
  ['sets65', 'Sets O/U 3.5 >=65%', 'OOS (N=6,547): 66.0% overall (77.5% >=70%) · Total Sets O/U 3.5 >= 65%'],
  ['set_m15', 'Fav -1.5 Sets >=65%', 'OOS (N=6,547): 79.8% hit rate · Favorite -1.5 Sets >= 65%'],
  ['s1m70', 'Set 1/Match >=70%', 'OOS (N=6,547): 80.9% hit rate (85.8% >=75%) · Set 1 & Match Double >= 70%'],
  ['pt_hcp75', 'Point Hcp >=75%', 'OOS (N=6,547): 90.5% across alt lines · Point Handicap >= 75%'],
  ['s1_ou60', 'Set 1 O/U >=60%', 'OOS (N=6,547): 63.5% at 45.5 (69.6% >=65%) · Set 1 O/U 45.5 >= 60%'],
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

function getBestReasonablePtHcp(hcpObj, low = 0.72, high = 0.88) {
  if (!hcpObj) return null
  const cands = []
  for (const v of Object.values(hcpObj)) {
    const sp = Number(v.line)
    if (v.home_cover != null) cands.push({ side: 'H', line: sp, prob: v.home_cover })
    if (v.away_cover != null) cands.push({ side: 'A', line: -sp, prob: v.away_cover })
  }
  const inBand = cands.filter(c => c.prob >= low && c.prob <= high)
  if (inBand.length > 0) {
    inBand.sort((a, b) => Math.abs(a.prob - 0.78) - Math.abs(b.prob - 0.78))
    return inBand[0]
  }
  cands.sort((a, b) => b.prob - a.prob)
  return cands[0] || null
}

function buildFallbackTeam(league, gender, teamCode, teamName, prof) {
  return {
    league,
    gender,
    team: teamCode,
    team_name: teamName || teamCode,
    rank: null,
    matches_played: prof?.matches_played ?? 0,
    vb_index: prof?.vb_index ?? 1500.0,
    elo: prof?.elo ?? 1500.0,
    win_pct: prof?.win_pct ?? 50.0,
    set_win_pct: prof?.set_win_pct ?? 50.0,
    set_win_pct_recent: prof?.set_win_pct_recent ?? 50.0,
    pt_share: prof?.pt_share ?? 50.0,
    pt_share_recent: prof?.pt_share_recent ?? 50.0,
    pt_diff_per_set: prof?.pt_diff_per_set ?? 0.0,
    pt_diff_recent: prof?.pt_diff_recent ?? 0.0,
    pts_per_set_env: prof?.pts_per_set_env ?? 45.4,
    s1_win_pct: prof?.s1_win_pct ?? 50.0,
    deuce_rate: prof?.deuce_rate ?? 12.0,
    sweep_30_rate: prof?.sweep_30_rate ?? 20.0,
    ridge_net: null,
  }
}

export default function VolleyballDashboard() {
  const [rankingsPayload, setRankingsPayload] = useState(null)
  const [dailyPayload, setDailyPayload] = useState(null)
  const [loading, setLoading] = useState(true)

  const [subTab, setSubTab] = useState('boards')
  const [regionFilter, setRegionFilter] = useState('ALL')
  const [leagueFilter, setLeagueFilter] = useState('ALL')
  const [boardSource, setBoardSource] = useState('upcoming')
  const [dateFilter, setDateFilter] = useState('all')
  const [strongOnly, setStrongOnly] = useState(false)
  const [boardFilter, setBoardFilter] = useState('all')

  const [search, setSearch] = useState('')
  const [minMatches, setMinMatches] = useState(5)
  const [sortCol, setSortCol] = useState('vb_index')
  const [sortDir, setSortDir] = useState('desc')

  // Calculator state
  const [calcLeague, setCalcLeague] = useState('ITALY_SUPERLEGA')
  const [homeKey, setHomeKey] = useState('')
  const [awayKey, setAwayKey] = useState('')
  const [homeB2b, setHomeB2b] = useState(false)
  const [awayB2b, setAwayB2b] = useState(false)

  const [oddsMlHome, setOddsMlHome] = useState('')
  const [oddsMlAway, setOddsMlAway] = useState('')
  const [setHcpLine, setSetHcpLine] = useState('-1.5')
  const [oddsSetHcpHome, setOddsSetHcpHome] = useState('')
  const [oddsSetHcpAway, setOddsSetHcpAway] = useState('')
  const [oddsSetsOver35, setOddsSetsOver35] = useState('')
  const [oddsSetsUnder35, setOddsSetsUnder35] = useState('')
  const [totPtsLine, setTotPtsLine] = useState('178.5')
  const [oddsTotOver, setOddsTotOver] = useState('')
  const [oddsTotUnder, setOddsTotUnder] = useState('')
  const [ptHcpLine, setPtHcpLine] = useState('-8.5')
  const [oddsPtHcpHome, setOddsPtHcpHome] = useState('')
  const [oddsPtHcpAway, setOddsPtHcpAway] = useState('')
  const [homeTtLine, setHomeTtLine] = useState('90.5')
  const [oddsHomeTtOver, setOddsHomeTtOver] = useState('')
  const [oddsHomeTtUnder, setOddsHomeTtUnder] = useState('')
  const [awayTtLine, setAwayTtLine] = useState('82.5')
  const [oddsAwayTtOver, setOddsAwayTtOver] = useState('')
  const [oddsAwayTtUnder, setOddsAwayTtUnder] = useState('')
  const [s1Line, setS1Line] = useState('45.5')
  const [oddsS1Over, setOddsS1Over] = useState('')
  const [oddsS1Under, setOddsS1Under] = useState('')
  const [oddsS1mHH, setOddsS1mHH] = useState('')
  const [oddsS1mAA, setOddsS1mAA] = useState('')

  useEffect(() => {
    let alive = true
    Promise.all([fetchSportRankings('volleyball'), fetchSportDaily('volleyball')])
      .then(([rk, dl]) => {
        if (!alive) return
        setRankingsPayload(rk)
        setDailyPayload(dl)
        const up = dl?.upcoming_matches || []
        const teams = rk?.teams || []
        if (up.length > 0) {
          setBoardSource('upcoming')
          setCalcLeague(up[0].league || 'ITALY_SUPERLEGA')
          setHomeKey(`${up[0].league}::${up[0].home_team}`)
          setAwayKey(`${up[0].league}::${up[0].away_team}`)
        } else if (teams.length >= 2) {
          setBoardSource('recent')
          const firstLg = teams[0].league
          const pool = teams.filter(t => t.league === firstLg)
          setCalcLeague(firstLg)
          setHomeKey(`${firstLg}::${pool[0].team}`)
          setAwayKey(`${firstLg}::${(pool[1] || pool[0]).team}`)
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
    const byLg = {}
    for (const t of teams) {
      const k = `${t.league}::${t.team}`
      map.set(k, t)
      ;(byLg[t.league] ||= []).push(t)
    }
    for (const m of [...upcomingMatches, ...recentMatches]) {
      const hk = `${m.league}::${m.home_team}`
      const ak = `${m.league}::${m.away_team}`
      if (!map.has(hk)) {
        const fb = buildFallbackTeam(m.league, m.gender, m.home_team, m.home_name, m.profiles?.home)
        map.set(hk, fb)
        ;(byLg[m.league] ||= []).push(fb)
      }
      if (!map.has(ak)) {
        const fb = buildFallbackTeam(m.league, m.gender, m.away_team, m.away_name, m.profiles?.away)
        map.set(ak, fb)
        ;(byLg[m.league] ||= []).push(fb)
      }
    }
    for (const lg of Object.keys(byLg)) {
      byLg[lg].sort((a, b) => (a.team_name || a.team).localeCompare(b.team_name || b.team))
    }
    return { teamMap: map, teamsByLeague: byLg }
  }, [teams, upcomingMatches, recentMatches])

  const leaguePool = teamsByLeague[calcLeague] || teamsByLeague.ITALY_SUPERLEGA || teams
  const homeTeamObj = teamMap.get(homeKey) || leaguePool[0] || null
  const awayTeamObj = teamMap.get(awayKey) || leaguePool[1] || leaguePool[0] || null

  const projection = useMemo(() => {
    if (!homeTeamObj || !awayTeamObj) return null
    const base = baselines[homeTeamObj.league] || baselines.ITALY_SUPERLEGA
    return evaluateVolleyballMatchup(homeTeamObj, awayTeamObj, base, { homeB2b, awayB2b })
  }, [homeTeamObj, awayTeamObj, baselines, homeB2b, awayB2b])

  const edges = useMemo(() => {
    if (!projection || !homeTeamObj || !awayTeamObj) return []
    const out = []
    const hNm = homeTeamObj.team_name || homeTeamObj.team
    const aNm = awayTeamObj.team_name || awayTeamObj.team
    const add = (label, prob, raw) => {
      const dec = parseOddsToDecimal(raw)
      if (!dec || prob == null) return
      const res = calcVolleyballEv(prob, dec)
      if (res) out.push({ label, ...res })
    }
    add(`ML ${hNm}`, projection.p_home_win, oddsMlHome)
    add(`ML ${aNm}`, projection.p_away_win, oddsMlAway)

    const sh = projection.set_handicaps?.[`home_${setHcpLine}`]
    if (sh) {
      const awaySp = setHcpLine.startsWith('-') ? `+${setHcpLine.slice(1)}` : `-${setHcpLine.slice(1)}`
      add(`${hNm} ${setHcpLine} Sets`, sh.home_cover, oddsSetHcpHome)
      add(`${aNm} ${awaySp} Sets`, sh.away_cover, oddsSetHcpAway)
    }

    add('Total Sets Over 3.5', projection.total_sets_ou?.['3.5']?.over, oddsSetsOver35)
    add('Total Sets Under 3.5', projection.total_sets_ou?.['3.5']?.under, oddsSetsUnder35)

    const ptOu = lookupOuProb(projection.total_points_ou, totPtsLine)
    if (ptOu) {
      add(`Match Pts Over ${totPtsLine}`, ptOu.over, oddsTotOver)
      add(`Match Pts Under ${totPtsLine}`, ptOu.under, oddsTotUnder)
    }

    const spPt = Number(ptHcpLine)
    const ph = lookupHcpProb(projection.point_handicaps, spPt)
    if (ph) {
      const aSp = -spPt
      add(`${hNm} ${spPt >= 0 ? '+' : ''}${spPt.toFixed(1)} Pts`, ph.home_cover, oddsPtHcpHome)
      add(`${aNm} ${aSp >= 0 ? '+' : ''}${aSp.toFixed(1)} Pts`, ph.away_cover, oddsPtHcpAway)
    }

    const ttH = lookupOuProb(projection.team_points_ou?.home, homeTtLine)
    if (ttH) {
      add(`${hNm} Pts Over ${homeTtLine}`, ttH.over, oddsHomeTtOver)
      add(`${hNm} Pts Under ${homeTtLine}`, ttH.under, oddsHomeTtUnder)
    }
    const ttA = lookupOuProb(projection.team_points_ou?.away, awayTtLine)
    if (ttA) {
      add(`${aNm} Pts Over ${awayTtLine}`, ttA.over, oddsAwayTtOver)
      add(`${aNm} Pts Under ${awayTtLine}`, ttA.under, oddsAwayTtUnder)
    }

    const s1O = projection.s1_totals_ou?.[s1Line]
    if (s1O) {
      add(`Set 1 Over ${s1Line}`, s1O.over, oddsS1Over)
      add(`Set 1 Under ${s1Line}`, s1O.under, oddsS1Under)
    }
    add(`Set 1/Match ${hNm}/${hNm}`, projection.s1_match?.['H/H'], oddsS1mHH)
    add(`Set 1/Match ${aNm}/${aNm}`, projection.s1_match?.['A/A'], oddsS1mAA)

    return out.sort((a, b) => b.evPct - a.evPct)
  }, [
    projection, homeTeamObj, awayTeamObj,
    oddsMlHome, oddsMlAway, setHcpLine, oddsSetHcpHome, oddsSetHcpAway,
    oddsSetsOver35, oddsSetsUnder35, totPtsLine, oddsTotOver, oddsTotUnder,
    ptHcpLine, oddsPtHcpHome, oddsPtHcpAway,
    homeTtLine, oddsHomeTtOver, oddsHomeTtUnder, awayTtLine, oddsAwayTtOver, oddsAwayTtUnder,
    s1Line, oddsS1Over, oddsS1Under, oddsS1mHH, oddsS1mAA,
  ])

  const loadMatchIntoCalculator = (m) => {
    setCalcLeague(m.league)
    setHomeKey(`${m.league}::${m.home_team}`)
    setAwayKey(`${m.league}::${m.away_team}`)
    setHomeB2b(Boolean(m.profiles?.home?.is_b2b))
    setAwayB2b(Boolean(m.profiles?.away?.is_b2b))

    const mo = m.market_odds || {}
    const manTot = m.market_total ?? mo.total_line
    const fairTot = m.fair_lines?.total_points || m.base_lines?.total_points || '174.5'
    if (manTot != null) {
      setTotPtsLine(Number(manTot).toFixed(1))
      setOddsTotOver(m.odds_over ? String(m.odds_over) : (mo.consensus_total_odds?.[0] ? String(mo.consensus_total_odds[0]) : ''))
      setOddsTotUnder(m.odds_under ? String(m.odds_under) : (mo.consensus_total_odds?.[1] ? String(mo.consensus_total_odds[1]) : ''))
    } else {
      setTotPtsLine(fairTot)
      setOddsTotOver('')
      setOddsTotUnder('')
    }

    const manSp = m.market_spread ?? mo.spread_line
    if (manSp != null) {
      const spN = Number(manSp)
      setPtHcpLine(`${spN >= 0 ? '+' : ''}${spN.toFixed(1)}`)
      setOddsPtHcpHome(m.odds_spread_home ? String(m.odds_spread_home) : (mo.consensus_spread_odds?.[0] ? String(mo.consensus_spread_odds[0]) : ''))
      setOddsPtHcpAway(m.odds_spread_away ? String(m.odds_spread_away) : (mo.consensus_spread_odds?.[1] ? String(mo.consensus_spread_odds[1]) : ''))
    } else {
      setPtHcpLine('-6.5')
      setOddsPtHcpHome('')
      setOddsPtHcpAway('')
    }

    const ml = mo.consensus_h2h_odds || m.market_ml_odds || []
    setOddsMlHome(ml[0] ? String(ml[0]) : '')
    setOddsMlAway(ml[1] ? String(ml[1]) : '')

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

    if (mo.sets_total_line === 3.5 && mo.sets_consensus_odds?.length >= 2) {
      setOddsSetsOver35(String(mo.sets_consensus_odds[0]))
      setOddsSetsUnder35(String(mo.sets_consensus_odds[1]))
    } else {
      setOddsSetsOver35('')
      setOddsSetsUnder35('')
    }

    const ttDisp = pickTeamTotalDisplay(m.team_points_ou, m.fair_lines, manTot, manSp)
    setHomeTtLine(ttDisp?.home?.line || '90.5')
    setAwayTtLine(ttDisp?.away?.line || '82.5')
    setOddsHomeTtOver('')
    setOddsHomeTtUnder('')
    setOddsAwayTtOver('')
    setOddsAwayTtUnder('')
    if (mo.p1_total_line != null && mo.p1_consensus_total_odds?.length >= 2) {
      setS1Line(Number(mo.p1_total_line).toFixed(1))
      setOddsS1Over(String(mo.p1_consensus_total_odds[0]))
      setOddsS1Under(String(mo.p1_consensus_total_odds[1]))
    } else {
      setS1Line('45.5')
      setOddsS1Over('')
      setOddsS1Under('')
    }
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
      if (!matchesCategory(t.league, t.gender, regionFilter)) return false
      if (leagueFilter !== 'ALL' && t.league !== leagueFilter) return false
      if ((t.matches_played || 0) < minMatches) return false
      if (q && !(t.team_name || '').toLowerCase().includes(q) && !t.team.toLowerCase().includes(q)) return false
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
  }, [teams, regionFilter, leagueFilter, minMatches, search, sortCol, sortDir])

  if (loading) {
    return <div className="loading">Loading Global Volleyball Engine…</div>
  }

  if (!rankingsPayload || teams.length === 0) {
    return (
      <div className="empty-state">
        <p>Volleyball VB-Index data not synced yet. Run <code>python volleyball/run_volleyball_daily.py</code> to generate data.</p>
      </div>
    )
  }

  const effectiveSource = (boardSource === 'upcoming' && upcomingMatches.length > 0) ? 'upcoming' : 'recent'
  const rawBoard = (effectiveSource === 'upcoming' ? upcomingMatches : recentMatches).filter(
    m => matchesCategory(m.league, m.gender, regionFilter) && (leagueFilter === 'ALL' || m.league === leagueFilter)
  )

  const boardMatchesToShow = rawBoard.filter(m => {
    if (effectiveSource === 'upcoming' && dateFilter !== 'all' && m.match_date !== dateFilter) return false
    if (strongOnly && m.alignment !== 'STRONG') return false
    if (boardFilter === 'pts65') {
      const o = m.total_points_ou?.['178.5'] || m.total_points_ou?.[m.base_lines?.total_points || '174.5']
      return o && Math.max(o.over ?? 0, o.under ?? 0) >= 0.65
    }
    if (boardFilter === 'sets65') {
      const s = m.total_sets_ou?.['3.5']
      return s && Math.max(s.over ?? 0, s.under ?? 0) >= 0.65
    }
    if (boardFilter === 'set_m15') {
      const pFav = m.p_home_win >= 0.5
        ? (m.set_handicaps?.['home_-1.5']?.home_cover ?? 0)
        : (m.set_handicaps?.['home_+1.5']?.away_cover ?? 0)
      return pFav >= 0.65
    }
    if (boardFilter === 's1m70') {
      const s1m = m.s1_match || {}
      return Math.max(s1m['H/H'] ?? 0, s1m['A/A'] ?? 0) >= 0.70
    }
    if (boardFilter === 'pt_hcp75') {
      const bp = getBestReasonablePtHcp(m.point_handicaps, 0.75, 0.96)
      return (bp?.prob ?? 0) >= 0.75
    }
    if (boardFilter === 's1_ou60') {
      const o = m.s1_totals_ou?.['45.5']
      return o && Math.max(o.over ?? 0, o.under ?? 0) >= 0.60
    }
    return true
  })

  return (
    <div className="trank-wrapper">
      <div className="trank-header-card">
        <div className="trank-title-block">
          <h2>Blowrout VB-Index — Global Volleyball Engine</h2>
          <p>
            {rankingsPayload.total_matches_indexed?.toLocaleString()} Best-of-5 matches indexed through {rankingsPayload.latest_match_date} ·{' '}
            {teams.length} clubs across {availableLeagues.length} leagues · Normalized Set Ridge SRS + Top-Down Bo5 DP &amp; Sideout Markov MC
          </p>
        </div>

        <div className="trank-tabs">
          <button className={`trank-tab ${subTab === 'boards' ? 'active' : ''}`} onClick={() => setSubTab('boards')}>
            {upcomingMatches.length > 0 ? `Upcoming Slate (${upcomingMatches.length})` : `Latest Graded (${recentMatches.length})`}
          </button>
          <button className={`trank-tab ${subTab === 'calculator' ? 'active' : ''}`} onClick={() => setSubTab('calculator')}>
            Matchup &amp; EV Calculator
          </button>
          <button className={`trank-tab ${subTab === 'power' ? 'active' : ''}`} onClick={() => setSubTab('power')}>
            VB-Index Rankings
          </button>
        </div>
      </div>

      {subTab !== 'calculator' && (
        <div className="trank-filters" style={{ marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
          {REGION_TABS.map(rt => (
            <button
              key={rt.id}
              className={`trank-tab ${regionFilter === rt.id ? 'active' : ''}`}
              onClick={() => {
                setRegionFilter(rt.id)
                if (leagueFilter !== 'ALL' && !matchesCategory(leagueFilter, '', rt.id)) setLeagueFilter('ALL')
              }}
            >
              {rt.label}
            </button>
          ))}
          <select className="control-select" value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}>
            <option value="ALL">
              All Leagues ({availableLeagues.filter(lg => matchesCategory(lg, '', regionFilter)).length})
            </option>
            {availableLeagues.filter(lg => matchesCategory(lg, '', regionFilter)).map(lg => (
              <option key={lg} value={lg}>{LEAGUE_LABELS[lg] || lg}</option>
            ))}
          </select>
        </div>
      )}

      {/* TAB 1: UPCOMING SLATE & GRADED BOARD */}
      {subTab === 'boards' && (
        <>
          <div className="trank-header-card">
            <div className="trank-title-block">
              <h2>
                {effectiveSource === 'upcoming'
                  ? `Upcoming Volleyball Fixtures (${boardMatchesToShow.length})`
                  : `Latest Graded Volleyball Slate (${(gradeSummary.dates || []).join(', ')})`}
              </h2>
              {effectiveSource === 'upcoming' ? (
                <p>
                  Starter Markets: Moneyline · Total Points O/U (bimodal 3/4/5-set pricing) · Total Sets O/U 3.5 · Set Handicaps ±1.5 · Point Handicaps · Set 1 / Match
                </p>
              ) : (
                gradeSummary.evaluated > 0 && (
                  <p>
                    Zero-Lookahead Verification ({gradeSummary.evaluated} games): ML <b>{gradeSummary.ml_accuracy_pct}%</b>
                    {gradeSummary.strong_n > 0 && ` · STRONG ${gradeSummary.strong_accuracy_pct}% (${gradeSummary.strong_n})`}
                    {gradeSummary.ou178_65_accuracy_pct != null && ` · Pts 178.5 >=65%: ${gradeSummary.ou178_65_accuracy_pct}% (${gradeSummary.ou178_65_n})`}
                    {gradeSummary.fav_m15_65_accuracy_pct != null && ` · Fav -1.5 >=65%: ${gradeSummary.fav_m15_65_accuracy_pct}% (${gradeSummary.fav_m15_65_n})`}
                    {gradeSummary.s1m_70_accuracy_pct != null && ` · S1/Match >=70%: ${gradeSummary.s1m_70_accuracy_pct}% (${gradeSummary.s1m_70_n})`}
                  </p>
                )
              )}
            </div>

            <div className="trank-filters" style={{ flexWrap: 'wrap', gap: 6 }}>
              {upcomingMatches.length > 0 && (
                <>
                  <button className={`trank-tab ${effectiveSource === 'upcoming' ? 'active' : ''}`} onClick={() => setBoardSource('upcoming')}>
                    Upcoming ({upcomingMatches.filter(m => matchesCategory(m.league, m.gender, regionFilter) && (leagueFilter === 'ALL' || m.league === leagueFilter)).length})
                  </button>
                  <button className={`trank-tab ${effectiveSource === 'recent' ? 'active' : ''}`} onClick={() => setBoardSource('recent')}>
                    Latest Graded ({recentMatches.filter(m => matchesCategory(m.league, m.gender, regionFilter) && (leagueFilter === 'ALL' || m.league === leagueFilter)).length})
                  </button>
                </>
              )}
              {effectiveSource === 'upcoming' && upcomingDates.length > 1 && (
                <select className="control-select" value={dateFilter} onChange={e => setDateFilter(e.target.value)}>
                  <option value="all">All Dates ({rawBoard.length})</option>
                  {upcomingDates.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              )}
              <button
                className={`trank-tab ${strongOnly ? 'active' : ''}`}
                onClick={() => setStrongOnly(prev => !prev)}
                title="Stack STRONG consensus tier (OOS: 85.7% ML) with any market filter"
              >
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
                  <th className="trank-th">League / Date</th>
                  <th className="trank-th">Matchup (Away @ Home)</th>
                  <th className="trank-th" title="Consensus Bo5 Moneyline & Fair Odds">ML Fair</th>
                  <th className="trank-th" title="Most Likely Bo5 Set Score & Set Handicaps ±1.5">Sets &amp; -1.5</th>
                  <th className="trank-th" title="Expected Total Match Points, Point Diff & Total Sets">Exp Pts (Sets)</th>
                  <th className="trank-th" title="Match Total Points O/U 178.5 & Total Sets O/U 3.5">Pts 178.5 / Sets 3.5</th>
                  <th className="trank-th" title="Point Handicap, Set 1 Winner / O/U 45.5 & S1-Match Double">Pt Hcp / S1</th>
                  <th className="trank-th">Tier</th>
                  <th className="trank-th">Book / Result</th>
                </tr>
              </thead>
              <tbody>
                {boardMatchesToShow.map((m) => {
                  const act = m.actual
                  const hp = m.profiles?.home
                  const ap = m.profiles?.away
                  const favSide = m.p_home_win >= 0.5 ? 'home' : 'away'
                  const favM15Prob = favSide === 'home'
                    ? (m.set_handicaps?.['home_-1.5']?.home_cover ?? 0)
                    : (m.set_handicaps?.['home_+1.5']?.away_cover ?? 0)
                  const topScore = Object.entries(m.score_probs || {}).sort((a, b) => b[1] - a[1])[0]

                  const evT = m.market_eval?.total
                  const balPts = (!evT && boardFilter !== 'pts65')
                    ? (m.fair_lines?.total_points ? { line: m.fair_lines.total_points, ...(m.fair_lines.total_points_probs || {}) } : pickBalancedOu(m.total_points_ou))
                    : null
                  const ptLine = evT ? String(evT.line) : (balPts ? balPts.line : '178.5')
                  const oPts = evT
                    ? { over: evT.over_prob, under: evT.under_prob }
                    : (balPts ? { over: balPts.over, under: balPts.under } : (m.total_points_ou?.['178.5'] || {}))
                  const p178Dir = (oPts.over ?? 0.5) >= (oPts.under ?? 0.5) ? 'O' : 'U'
                  const p178 = Math.max(oPts.over ?? 0, oPts.under ?? 0)
                  const ptBookOdd = evT ? (p178Dir === 'O' ? evT.over_odd : evT.under_odd) : null

                  const evSets = m.market_eval?.sets_total
                  const setsLine = evSets ? String(evSets.line) : '3.5'
                  const sOu = evSets ? { over: evSets.over_prob, under: evSets.under_prob } : (m.total_sets_ou?.['3.5'] || {})
                  const s35Dir = (sOu.over ?? 0.5) >= (sOu.under ?? 0.5) ? 'O' : 'U'
                  const s35P = Math.max(sOu.over ?? 0, sOu.under ?? 0)

                  const evS = m.market_eval?.spread
                  const isAltHcpFilter = boardFilter === 'pt_hcp75'
                  const balPtHcp = m.fair_lines?.point_hcp || pickBalancedHcp(m.point_handicaps)
                  const bestPtHcp = isAltHcpFilter
                    ? getBestReasonablePtHcp(m.point_handicaps, 0.75, 0.88)
                    : (evS
                        ? ((evS.home_cover >= evS.away_cover)
                            ? { side: 'H', line: evS.line, prob: evS.home_cover, odd: evS.home_odd, isMkt: true }
                            : { side: 'A', line: -evS.line, prob: evS.away_cover, odd: evS.away_odd, isMkt: true })
                        : (balPtHcp
                            ? ((balPtHcp.home_cover >= balPtHcp.away_cover)
                                ? { side: 'H', line: balPtHcp.line, prob: balPtHcp.home_cover, isMkt: false }
                                : { side: 'A', line: -balPtHcp.line, prob: balPtHcp.away_cover, isMkt: false })
                            : getBestReasonablePtHcp(m.point_handicaps, 0.75, 0.88)))
                  const s1m = m.s1_match || {}
                  const s1mPick = (s1m['H/H'] ?? 0) >= (s1m['A/A'] ?? 0) ? 'H/H' : 'A/A'
                  const s1mProb = Math.max(s1m['H/H'] ?? 0, s1m['A/A'] ?? 0)
                  const mktMl = m.market_ml_odds || m.market_odds?.consensus_h2h_odds

                  return (
                    <tr key={m.match_id} className="trank-row">
                      <td className="trank-td trank-mono" style={{ textAlign: 'left' }}>
                        <div className="trank-bold" style={{ color: 'var(--text-header)' }}>
                          <span className="trank-tier-pill trank-tier-b" style={{ marginRight: 5 }}>{m.league}</span>
                          {m.match_date}
                        </div>
                        <div className="trank-league-sub">
                          {formatUtcShort(m.start_time_utc) || m.status} · {m.gender}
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
                          VB: {ap?.vb_index?.toFixed(0)} vs {hp?.vb_index?.toFixed(0)} · Pt%: {ap?.pt_share?.toFixed(1)}% / {hp?.pt_share?.toFixed(1)}%
                        </div>
                      </td>
                      <td className="trank-td trank-mono trank-bold">
                        <div>
                          <span style={m.pick_side === 'away' ? { color: '#38bdf8' } : {}}>{(m.p_away_win * 100).toFixed(1)}%</span>
                          {' / '}
                          <span style={m.pick_side === 'home' ? { color: '#38bdf8' } : {}}>{(m.p_home_win * 100).toFixed(1)}%</span>
                        </div>
                        <div className="trank-subpct">{m.fair_odds_away?.toFixed(2)} / {m.fair_odds_home?.toFixed(2)}</div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          {topScore ? `${topScore[0]} (${(topScore[1] * 100).toFixed(0)}%)` : '—'}
                        </div>
                        <div className="trank-subpct">
                          <span className={favM15Prob >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>
                            {favSide === 'home' ? 'H' : 'A'}-1.5 {(favM15Prob * 100).toFixed(0)}%
                          </span>
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div className="trank-bold">{m.expected_total_points?.toFixed(1)}</div>
                        <div className="trank-subpct">
                          {m.expected_sets?.toFixed(2)} sets · Diff {m.expected_point_diff >= 0 ? '+' : ''}{m.expected_point_diff?.toFixed(1)}
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          <span style={{ fontSize: 10, color: evT ? '#38bdf8' : '#94a3b8', marginRight: 3 }}>{evT ? 'Mkt' : 'Fair'}</span>
                          {p178Dir}{ptLine}{' '}
                          <span className={p178 >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>{(p178 * 100).toFixed(0)}%</span>
                          {ptBookOdd && <span className="trank-subpct"> @{ptBookOdd}</span>}
                        </div>
                        <div className="trank-subpct">
                          {s35Dir}{setsLine} Sets <span className={s35P >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>{(s35P * 100).toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          {bestPtHcp && (
                            <span className={bestPtHcp.prob >= 0.75 ? 'trank-pos-hi trank-bold' : ''}>
                              {bestPtHcp.isMkt ? 'Mkt ' : ''}{bestPtHcp.side}{bestPtHcp.line >= 0 ? '+' : ''}{bestPtHcp.line.toFixed(1)} {(bestPtHcp.prob * 100).toFixed(0)}%
                              {bestPtHcp.odd ? ` @${bestPtHcp.odd}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="trank-subpct">
                          S1 {(m.p_s1_home >= 0.5 ? 'H' : 'A')} {(Math.max(m.p_s1_home, m.p_s1_away) * 100).toFixed(0)}% ·{' '}
                          <span className={s1mProb >= 0.70 ? 'trank-pos-hi trank-bold' : ''}>{s1mPick} {(s1mProb * 100).toFixed(0)}%</span>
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
                              {act.away_sets}-{act.home_sets} ({act.away_points}-{act.home_points}) {act.ml_correct ? '✓' : '✗'}
                            </div>
                            <div className="trank-subpct">TotPts: {act.total_points} · S1: {act.s1_away}-{act.s1_home}</div>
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
                                {mktMl && mktMl.length >= 2 ? `${mktMl[1]}/${mktMl[0]}` : ''}
                                {m.market_total != null ? ` · O/U ${m.market_total}` : ''}
                                {m.market_spread != null ? ` · Pts ${m.market_spread >= 0 ? '+' : ''}${m.market_spread}` : ''}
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
            <div className="darts-card-title">Volleyball Matchup Setup &amp; Pre-Game Profile</div>
            <div className="darts-selectors" style={{ gridTemplateColumns: '0.9fr 1.2fr auto 1.2fr' }}>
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
                      {t.team_name || t.team} ({Number(t.vb_index).toFixed(0)})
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
                      {t.team_name || t.team} ({Number(t.vb_index).toFixed(0)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="trank-filters" style={{ marginTop: 4 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={homeB2b} onChange={e => setHomeB2b(e.target.checked)} />
                Home Back-to-Back (0-1d rest)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={awayB2b} onChange={e => setAwayB2b(e.target.checked)} />
                Away Back-to-Back (0-1d rest)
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
                  ['VB-Index / Elo', `${Number(homeTeamObj.vb_index).toFixed(1)} / ${Number(homeTeamObj.elo).toFixed(0)}`, `${Number(awayTeamObj.vb_index).toFixed(1)} / ${Number(awayTeamObj.elo).toFixed(0)}`],
                  ['Set Win% / Pt Share%', `${fmtNum(homeTeamObj.set_win_pct, 1, '%')} / ${fmtNum(homeTeamObj.pt_share, 2, '%')}`, `${fmtNum(awayTeamObj.set_win_pct, 1, '%')} / ${fmtNum(awayTeamObj.pt_share, 2, '%')}`],
                  ['Pt Diff/Set / Ridge Net', `${homeTeamObj.pt_diff_per_set >= 0 ? '+' : ''}${fmtNum(homeTeamObj.pt_diff_per_set, 2)} / ${homeTeamObj.ridge_net != null ? (homeTeamObj.ridge_net >= 0 ? '+' : '') + Number(homeTeamObj.ridge_net).toFixed(2) : '—'}`, `${awayTeamObj.pt_diff_per_set >= 0 ? '+' : ''}${fmtNum(awayTeamObj.pt_diff_per_set, 2)} / ${awayTeamObj.ridge_net != null ? (awayTeamObj.ridge_net >= 0 ? '+' : '') + Number(awayTeamObj.ridge_net).toFixed(2) : '—'}`],
                  ['Set 1 Win% / 3-0 Sweep%', `${fmtNum(homeTeamObj.s1_win_pct, 1, '%')} / ${fmtNum(homeTeamObj.sweep_30_rate, 1, '%')}`, `${fmtNum(awayTeamObj.s1_win_pct, 1, '%')} / ${fmtNum(awayTeamObj.sweep_30_rate, 1, '%')}`],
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
                <div className="darts-kpi-lbl">Total Points Exp</div>
                <div className="darts-kpi-val">{projection.expected_total_points.toFixed(1)}</div>
                <div className="darts-kpi-sub">O{totPtsLine}: {((lookupOuProb(projection.total_points_ou, totPtsLine)?.over ?? 0) * 100).toFixed(1)}% · U: {((lookupOuProb(projection.total_points_ou, totPtsLine)?.under ?? 0) * 100).toFixed(1)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Sets O/U 3.5</div>
                <div className="darts-kpi-val">{projection.expected_sets.toFixed(2)}</div>
                <div className="darts-kpi-sub">O3.5: {(projection.total_sets_ou['3.5'].over * 100).toFixed(1)}% · U3.5: {(projection.total_sets_ou['3.5'].under * 100).toFixed(1)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Point Margin (H-A)</div>
                <div className="darts-kpi-val">{projection.expected_point_diff >= 0 ? '+' : ''}{projection.expected_point_diff.toFixed(1)}</div>
                <div className="darts-kpi-sub">{projection.expected_home_points.toFixed(1)} vs {projection.expected_away_points.toFixed(1)}</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Set 1 / Match</div>
                <div className="darts-kpi-val">{(Math.max(projection.s1_match['H/H'], projection.s1_match['A/A']) * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">H/H {(projection.s1_match['H/H'] * 100).toFixed(0)}% · A/A {(projection.s1_match['A/A'] * 100).toFixed(0)}%</div>
              </div>
            </div>

            <div className="darts-scores-strip">
              <span className="darts-scores-lbl">Exact Scoreline Matrix:</span>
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
              Enter decimal (e.g. <code>1.90</code>) or American (e.g. <code>-115</code>, <code>+145</code>) odds across Starter Volleyball Markets to compute EV% and Quarter-Kelly stake.
            </p>

            <div className="darts-odds-grid">
              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Match Moneyline (Bo5)</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`${homeTeamObj.team} ML`} value={oddsMlHome} onChange={e => setOddsMlHome(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayTeamObj.team} ML`} value={oddsMlAway} onChange={e => setOddsMlAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Set Handicap (Home)
                  <select className="darts-mini-select" value={setHcpLine} onChange={e => setSetHcpLine(e.target.value)}>
                    <option value="-1.5">-1.5</option>
                    <option value="+1.5">+1.5</option>
                    <option value="-2.5">-2.5</option>
                    <option value="+2.5">+2.5</option>
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home ${setHcpLine}`} value={oddsSetHcpHome} onChange={e => setOddsSetHcpHome(e.target.value)} />
                  <input className="darts-input" placeholder="Away opp" value={oddsSetHcpAway} onChange={e => setOddsSetHcpAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Total Sets O/U 3.5</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder="Over 3.5 Sets" value={oddsSetsOver35} onChange={e => setOddsSetsOver35(e.target.value)} />
                  <input className="darts-input" placeholder="Under 3.5 Sets" value={oddsSetsUnder35} onChange={e => setOddsSetsUnder35(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total Match Points O/U
                  <select className="darts-mini-select" value={totPtsLine} onChange={e => setTotPtsLine(e.target.value)}>
                    {[...new Set([totPtsLine, ...TOTAL_POINT_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${totPtsLine}`} value={oddsTotOver} onChange={e => setOddsTotOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${totPtsLine}`} value={oddsTotUnder} onChange={e => setOddsTotUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Point Handicap (Home)
                  <select className="darts-mini-select" value={ptHcpLine} onChange={e => setPtHcpLine(e.target.value)}>
                    {[...new Set([ptHcpLine, ...POINT_HCP_SPREADS.map(sp => `${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`)])].sort((a, b) => Number(a) - Number(b)).map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home ${ptHcpLine}`} value={oddsPtHcpHome} onChange={e => setOddsPtHcpHome(e.target.value)} />
                  <input className="darts-input" placeholder="Away opp" value={oddsPtHcpAway} onChange={e => setOddsPtHcpAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {homeTeamObj.team} Team Total Pts
                  <select className="darts-mini-select" value={homeTtLine} onChange={e => setHomeTtLine(e.target.value)}>
                    {[...new Set([homeTtLine, ...TEAM_POINT_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home O ${homeTtLine}`} value={oddsHomeTtOver} onChange={e => setOddsHomeTtOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Home U ${homeTtLine}`} value={oddsHomeTtUnder} onChange={e => setOddsHomeTtUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {awayTeamObj.team} Team Total Pts
                  <select className="darts-mini-select" value={awayTtLine} onChange={e => setAwayTtLine(e.target.value)}>
                    {[...new Set([awayTtLine, ...TEAM_POINT_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Away O ${awayTtLine}`} value={oddsAwayTtOver} onChange={e => setOddsAwayTtOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Away U ${awayTtLine}`} value={oddsAwayTtUnder} onChange={e => setOddsAwayTtUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Set 1 Total Pts O/U
                  <select className="darts-mini-select" value={s1Line} onChange={e => setS1Line(e.target.value)}>
                    {S1_TOTAL_LINES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`S1 Over ${s1Line}`} value={oddsS1Over} onChange={e => setOddsS1Over(e.target.value)} />
                  <input className="darts-input" placeholder={`S1 Under ${s1Line}`} value={oddsS1Under} onChange={e => setOddsS1Under(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Set 1 &amp; Match Double</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`H/H (${homeTeamObj.team})`} value={oddsS1mHH} onChange={e => setOddsS1mHH(e.target.value)} />
                  <input className="darts-input" placeholder={`A/A (${awayTeamObj.team})`} value={oddsS1mAA} onChange={e => setOddsS1mAA(e.target.value)} />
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
                  {['165.5', '174.5', '176.5', '178.5', '180.5', '182.5', '184.5'].map(l => {
                    const v = projection.total_points_ou[l]
                    return (
                      <div key={`pt-${l}`} className="darts-quick-row">
                        <span>Pts {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {S1_TOTAL_LINES.map(l => {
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

      {/* TAB 3: VB-INDEX POWER RANKINGS */}
      {subTab === 'power' && (
        <>
          <div className="trank-filters">
            <input
              type="text"
              className="trank-search"
              placeholder="Search team (e.g. Perugia, Trentino, Conegliano, VakifBank, Osaka)..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <select className="control-select" value={minMatches} onChange={e => setMinMatches(Number(e.target.value))}>
              <option value={5}>Min 5 Games</option>
              <option value={15}>Min 15 Games</option>
              <option value={30}>Min 30 Games</option>
            </select>
            <div className="trank-subpct" style={{ marginLeft: 'auto' }}>
              Click Set Home / Set Away to analyze any matchup
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <Th col="rank" label="#" title="Overall VB-Index Rank" />
                  <Th col="team_name" label="TEAM" title="Team Name & League" />
                  <Th col="matches_played" label="GP" title="Indexed Matches" />
                  <Th col="vb_index" label="VB-INDEX" title="Composite Elo + Point Diff/Set + Normalized Ridge SRS" />
                  <Th col="elo" label="ELO" title="Zero-Lookahead Bo5 Elo" />
                  <Th col="set_win_pct" label="SET%" title="Venue-Neutral Set Win Percentage" />
                  <Th col="pt_share" label="PT SHARE%" title="Venue-Neutral Rally Point Share %" />
                  <Th col="pt_diff_per_set" label="PT DIFF/SET" title="Point Differential per Standard 25-pt Set" />
                  <Th col="pts_per_set_env" label="PACE/SET" title="Average Total Points per 25-pt Set Environment" />
                  <Th col="ridge_net" label="RIDGE NET" title="Opponent-Adjusted Set Point Margin" />
                </tr>
              </thead>
              <tbody>
                {filteredRankings.map(t => (
                  <tr key={`${t.league}::${t.team}`} className="trank-row">
                    <td className="trank-td trank-rk">{t.rank}</td>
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
                    <td className="trank-td trank-mono trank-bold" style={{ color: '#38bdf8' }}>{fmtNum(t.vb_index, 1)}</td>
                    <td className="trank-td trank-mono trank-bold">{fmtNum(t.elo, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.set_win_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.pt_share, 2, '%')}</td>
                    <td className={`trank-td trank-mono ${t.pt_diff_per_set >= 1.0 ? 'trank-pos-hi' : (t.pt_diff_per_set <= -1.0 ? 'trank-neg' : '')}`}>
                      {t.pt_diff_per_set >= 0 ? '+' : ''}{fmtNum(t.pt_diff_per_set, 2)}
                    </td>
                    <td className="trank-td trank-mono">{fmtNum(t.pts_per_set_env, 1)}</td>
                    <td className={`trank-td trank-mono ${(t.ridge_net ?? 0) >= 0.8 ? 'trank-pos-hi' : ((t.ridge_net ?? 0) <= -0.8 ? 'trank-neg' : '')}`}>
                      {t.ridge_net != null ? `${t.ridge_net >= 0 ? '+' : ''}${Number(t.ridge_net).toFixed(2)}` : '—'}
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
