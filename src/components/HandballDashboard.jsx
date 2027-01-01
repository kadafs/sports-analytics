import { useState, useEffect, useMemo } from 'react'
import { fetchSportRankings, fetchSportDaily } from '../api'
import {
  evaluateHandballMatchup,
  parseOddsToDecimal,
  decimalToAmerican,
  calcHandballEv,
  lookupOuProb,
  lookupHcpProb,
  pickBalancedOu,
  pickBalancedHcp,
  pickTeamTotalDisplay,
  FT_TOTAL_LINES,
  H1_TOTAL_LINES,
  TEAM_TOTAL_LINES,
  FT_HCP_SPREADS,
  H1_HCP_SPREADS,
} from '../handballEngine'

const DEFAULT_ASC_COLS = new Set(['rank', 'def_reg', 'h1_ga', 'h2_ga'])

const MEN_TIER_A = new Set(['BUNDESLIGA', 'STARLIGUE', 'DENMARK_HERRE', 'LIGA_ASOBAL', 'SWEDEN_HANDBOLLSLIGAN', 'HUNGARY_NBI', 'EHF_CL'])
const WOMEN_LEAGUES = new Set(['DENMARK_WOMEN', 'FRANCE_WOMEN', 'GERMANY_WOMEN', 'HUNGARY_WOMEN', 'SWEDEN_WOMEN', 'NORWAY_WOMEN', 'EHF_CL_WOMEN'])

const LEAGUE_ORDER = [
  'BUNDESLIGA', 'STARLIGUE', 'DENMARK_HERRE', 'LIGA_ASOBAL', 'SWEDEN_HANDBOLLSLIGAN',
  'HUNGARY_NBI', 'POLAND_SUPERLIGA', 'BUNDESLIGA_2', 'PORTUGAL_ANDEBOL', 'NORWAY_REMA',
  'CZECH_EXTRALIGA', 'ROMANIA_LIGA', 'EHF_CL', 'EHF_EL',
  'DENMARK_WOMEN', 'FRANCE_WOMEN', 'GERMANY_WOMEN', 'HUNGARY_WOMEN', 'SWEDEN_WOMEN', 'NORWAY_WOMEN', 'EHF_CL_WOMEN',
]

const LEAGUE_LABELS = {
  BUNDESLIGA: 'Germany Bundesliga',
  BUNDESLIGA_2: 'Germany 2. Bundesliga',
  STARLIGUE: 'France Starligue',
  LIGA_ASOBAL: 'Spain Liga ASOBAL',
  DENMARK_HERRE: 'Denmark Herreligaen',
  SWEDEN_HANDBOLLSLIGAN: 'Sweden Handbollsligan',
  NORWAY_REMA: 'Norway REMA 1000',
  HUNGARY_NBI: 'Hungary NB I',
  POLAND_SUPERLIGA: 'Poland Superliga',
  PORTUGAL_ANDEBOL: 'Portugal Andebol 1',
  ROMANIA_LIGA: 'Romania Liga Nationala',
  CZECH_EXTRALIGA: 'Czech Extraliga',
  EHF_CL: 'EHF Champions League',
  EHF_EL: 'EHF European League',
  DENMARK_WOMEN: 'Denmark Kvindeligaen (W)',
  FRANCE_WOMEN: 'France LFH (W)',
  GERMANY_WOMEN: 'Germany Bundesliga (W)',
  HUNGARY_WOMEN: 'Hungary NB I (W)',
  SWEDEN_WOMEN: 'Sweden Handbollsligan (W)',
  NORWAY_WOMEN: 'Norway REMA 1000 (W)',
  EHF_CL_WOMEN: 'EHF Champions League (W)',
}

const REGION_TABS = [
  { id: 'ALL', label: 'All Leagues' },
  { id: 'MEN_A', label: 'Men Tier A + CL' },
  { id: 'MEN_B', label: 'Men Tier B + EL' },
  { id: 'WOMEN', label: 'Women + CL (W)' },
]

function matchesCategory(lg, gd, cat) {
  if (cat === 'ALL') return true
  const isW = gd === 'WOMEN' || WOMEN_LEAGUES.has(lg)
  if (cat === 'WOMEN') return isW
  if (cat === 'MEN_A') return !isW && MEN_TIER_A.has(lg)
  if (cat === 'MEN_B') return !isW && !MEN_TIER_A.has(lg)
  return true
}

// Empirically verified OOS market thresholds from validate_handball.py (N=5,262 OOS)
const BOARD_MARKET_FILTERS = [
  ['dc80', 'DC >=80%', 'OOS (N=5,262): 93.0% hit rate · 60m Double Chance 1X/X2 >= 80%'],
  ['reg70', '3-Way >=70%', 'OOS (N=5,262): 87.9% hit rate · 60m Reg Win >= 70%'],
  ['htft70', 'HT/FT >=70%', 'OOS (N=5,261): 88.8% hit rate · Half/Full Double H/H or A/A >= 70%'],
  ['h1_hcp75', '1H Hcp >=75%', 'OOS (N=5,261): 87.4% hit rate across alt lines · 1st Half Handicap >= 75%'],
  ['ft_hcp80', 'FT Hcp >=80%', 'OOS (N=5,262): 92.8% hit rate across alt lines · FT Alt Handicap >= 80%'],
  ['tt75', 'Team Tot >=75%', 'OOS (N=5,262): 86.2% hit rate across alt lines · Team Total >= 75%'],
  ['ft_ou65', 'FT O/U >=65%', 'OOS (N=5,262): 73.1% on base line (77.3% >=70%) · Match Total >= 65%'],
  ['h1_ou65', '1H O/U >=65%', 'OOS (N=5,261): 71.9% on base line (74.7% alt menu) · 1st Half Total >= 65%'],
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

function bestEntry(dictObj, extractor) {
  if (!dictObj) return null
  let best = null
  for (const [k, v] of Object.entries(dictObj)) {
    const cand = extractor(k, v)
    if (cand && (!best || cand.prob > best.prob)) best = cand
  }
  return best
}

function getBestTeamTotal(ttObj, baseTeamAvg = 29.5) {
  if (!ttObj) return null
  let best = null
  for (const side of ['away', 'home']) {
    const map = ttObj[side] || {}
    for (const [line, obj] of Object.entries(map)) {
      if (Math.abs(Number(line) - baseTeamAvg) > 4.5) continue
      const pO = obj.over ?? 0
      const pU = obj.under ?? 0
      const dir = pO >= pU ? 'O' : 'U'
      const prob = Math.max(pO, pU)
      if (!best || prob > best.prob) {
        best = { side: side === 'home' ? 'H' : 'A', dir, line, prob }
      }
    }
  }
  return best
}

function getBestReasonableHcp(hcpObj, targetLow = 0.72, targetHigh = 0.88) {
  if (!hcpObj) return null
  const cands = []
  for (const v of Object.values(hcpObj)) {
    const sp = Number(v.line)
    if (v.home_cover != null) cands.push({ side: 'H', line: sp, prob: v.home_cover })
    if (v.away_cover != null) cands.push({ side: 'A', line: -sp, prob: v.away_cover })
  }
  const inBand = cands.filter(c => c.prob >= targetLow && c.prob <= targetHigh)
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
    hb_index: prof?.hb_index ?? 1500.0,
    elo: prof?.elo ?? 1500.0,
    win_pct: prof?.win_pct ?? 50.0,
    reg_win_pct: prof?.reg_win_pct ?? 45.0,
    att_reg: prof?.att_reg ?? 29.8,
    def_reg: prof?.def_reg ?? 29.8,
    att_recent: prof?.att_recent ?? prof?.att_reg ?? 29.8,
    def_recent: prof?.def_recent ?? prof?.def_reg ?? 29.8,
    h1_gf: prof?.h1_gf ?? 14.7,
    h1_ga: prof?.h1_ga ?? 14.7,
    h2_gf: prof?.h2_gf ?? 15.1,
    h2_ga: prof?.h2_ga ?? 15.1,
    h1_share_off: prof?.h1_share_off ?? 49.5,
    h1_share_def: prof?.h1_share_def ?? 49.5,
    total_sd_team: prof?.total_sd_team ?? 6.8,
    margin_sd_team: prof?.margin_sd_team ?? 5.4,
    ridge_off: null,
    ridge_def: null,
    ridge_net: null,
  }
}

export default function HandballDashboard() {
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

  // Power rankings table
  const [search, setSearch] = useState('')
  const [minMatches, setMinMatches] = useState(5)
  const [sortCol, setSortCol] = useState('hb_index')
  const [sortDir, setSortDir] = useState('desc')

  // Interactive calculator state
  const [calcLeague, setCalcLeague] = useState('BUNDESLIGA')
  const [homeKey, setHomeKey] = useState('')
  const [awayKey, setAwayKey] = useState('')
  const [homeB2b, setHomeB2b] = useState(false)
  const [awayB2b, setAwayB2b] = useState(false)

  // Sportsbook odds inputs
  const [oddsDnbHome, setOddsDnbHome] = useState('')
  const [oddsDnbAway, setOddsDnbAway] = useState('')
  const [oddsRegHome, setOddsRegHome] = useState('')
  const [oddsRegDraw, setOddsRegDraw] = useState('')
  const [oddsRegAway, setOddsRegAway] = useState('')
  const [ftHcpLine, setFtHcpLine] = useState('-2.5')
  const [oddsFtHcpHome, setOddsFtHcpHome] = useState('')
  const [oddsFtHcpAway, setOddsFtHcpAway] = useState('')
  const [h1HcpLine, setH1HcpLine] = useState('-1.5')
  const [oddsH1HcpHome, setOddsH1HcpHome] = useState('')
  const [oddsH1HcpAway, setOddsH1HcpAway] = useState('')
  const [totLine, setTotLine] = useState('59.5')
  const [oddsTotOver, setOddsTotOver] = useState('')
  const [oddsTotUnder, setOddsTotUnder] = useState('')
  const [h1TotLine, setH1TotLine] = useState('29.5')
  const [oddsH1Over, setOddsH1Over] = useState('')
  const [oddsH1Under, setOddsH1Under] = useState('')
  const [homeTtLine, setHomeTtLine] = useState('29.5')
  const [oddsHomeTtOver, setOddsHomeTtOver] = useState('')
  const [oddsHomeTtUnder, setOddsHomeTtUnder] = useState('')
  const [awayTtLine, setAwayTtLine] = useState('28.5')
  const [oddsAwayTtOver, setOddsAwayTtOver] = useState('')
  const [oddsAwayTtUnder, setOddsAwayTtUnder] = useState('')
  const [oddsHtftHH, setOddsHtftHH] = useState('')
  const [oddsHtftAA, setOddsHtftAA] = useState('')

  useEffect(() => {
    let alive = true
    Promise.all([fetchSportRankings('handball'), fetchSportDaily('handball')])
      .then(([rk, dl]) => {
        if (!alive) return
        setRankingsPayload(rk)
        setDailyPayload(dl)
        const up = dl?.upcoming_matches || []
        const teams = rk?.teams || []
        if (up.length > 0) {
          setBoardSource('upcoming')
          setCalcLeague(up[0].league || 'BUNDESLIGA')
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

  const leaguePool = teamsByLeague[calcLeague] || teamsByLeague.BUNDESLIGA || teams
  const homeTeamObj = teamMap.get(homeKey) || leaguePool[0] || null
  const awayTeamObj = teamMap.get(awayKey) || leaguePool[1] || leaguePool[0] || null

  const projection = useMemo(() => {
    if (!homeTeamObj || !awayTeamObj) return null
    const base = baselines[homeTeamObj.league] || baselines.BUNDESLIGA
    return evaluateHandballMatchup(homeTeamObj, awayTeamObj, base, { homeB2b, awayB2b })
  }, [homeTeamObj, awayTeamObj, baselines, homeB2b, awayB2b])

  const edges = useMemo(() => {
    if (!projection || !homeTeamObj || !awayTeamObj) return []
    const out = []
    const hNm = homeTeamObj.team_name || homeTeamObj.team
    const aNm = awayTeamObj.team_name || awayTeamObj.team
    const add = (label, prob, raw) => {
      const dec = parseOddsToDecimal(raw)
      if (!dec || prob == null) return
      const res = calcHandballEv(prob, dec)
      if (res) out.push({ label, ...res })
    }
    add(`DNB ${hNm}`, projection.p_home_win, oddsDnbHome)
    add(`DNB ${aNm}`, projection.p_away_win, oddsDnbAway)
    add(`60m Reg ${hNm}`, projection.reg_60m.home, oddsRegHome)
    add('60m Reg Draw', projection.reg_60m.draw, oddsRegDraw)
    add(`60m Reg ${aNm}`, projection.reg_60m.away, oddsRegAway)

    const spFt = Number(ftHcpLine)
    const ftH = lookupHcpProb(projection.ft_handicaps, spFt)
    if (ftH) {
      const awaySp = -spFt
      add(`${hNm} ${spFt >= 0 ? '+' : ''}${spFt.toFixed(1)}`, ftH.home_cover, oddsFtHcpHome)
      add(`${aNm} ${awaySp >= 0 ? '+' : ''}${awaySp.toFixed(1)}`, ftH.away_cover, oddsFtHcpAway)
    }

    const spH1 = Number(h1HcpLine)
    const h1H = lookupHcpProb(projection.h1_handicaps, spH1)
    if (h1H) {
      const awaySp1 = -spH1
      add(`1H ${hNm} ${spH1 >= 0 ? '+' : ''}${spH1.toFixed(1)}`, h1H.home_cover, oddsH1HcpHome)
      add(`1H ${aNm} ${awaySp1 >= 0 ? '+' : ''}${awaySp1.toFixed(1)}`, h1H.away_cover, oddsH1HcpAway)
    }

    const ftO = lookupOuProb(projection.ft_totals_ou, totLine)
    if (ftO) {
      add(`FT Over ${totLine}`, ftO.over, oddsTotOver)
      add(`FT Under ${totLine}`, ftO.under, oddsTotUnder)
    }
    const h1O = lookupOuProb(projection.h1_totals_ou, h1TotLine)
    if (h1O) {
      add(`1H Over ${h1TotLine}`, h1O.over, oddsH1Over)
      add(`1H Under ${h1TotLine}`, h1O.under, oddsH1Under)
    }
    const ttH = lookupOuProb(projection.team_totals_ou?.home, homeTtLine)
    if (ttH) {
      add(`${hNm} TT Over ${homeTtLine}`, ttH.over, oddsHomeTtOver)
      add(`${hNm} TT Under ${homeTtLine}`, ttH.under, oddsHomeTtUnder)
    }
    const ttA = lookupOuProb(projection.team_totals_ou?.away, awayTtLine)
    if (ttA) {
      add(`${aNm} TT Over ${awayTtLine}`, ttA.over, oddsAwayTtOver)
      add(`${aNm} TT Under ${awayTtLine}`, ttA.under, oddsAwayTtUnder)
    }
    add(`HT/FT ${hNm}/${hNm}`, projection.ht_ft?.['H/H'], oddsHtftHH)
    add(`HT/FT ${aNm}/${aNm}`, projection.ht_ft?.['A/A'], oddsHtftAA)

    return out.sort((a, b) => b.evPct - a.evPct)
  }, [
    projection, homeTeamObj, awayTeamObj,
    oddsDnbHome, oddsDnbAway, oddsRegHome, oddsRegDraw, oddsRegAway,
    ftHcpLine, oddsFtHcpHome, oddsFtHcpAway,
    h1HcpLine, oddsH1HcpHome, oddsH1HcpAway,
    totLine, oddsTotOver, oddsTotUnder,
    h1TotLine, oddsH1Over, oddsH1Under,
    homeTtLine, oddsHomeTtOver, oddsHomeTtUnder,
    awayTtLine, oddsAwayTtOver, oddsAwayTtUnder,
    oddsHtftHH, oddsHtftAA,
  ])

  const loadMatchIntoCalculator = (m) => {
    setCalcLeague(m.league)
    setHomeKey(`${m.league}::${m.home_team}`)
    setAwayKey(`${m.league}::${m.away_team}`)
    setHomeB2b(Boolean(m.profiles?.home?.is_b2b))
    setAwayB2b(Boolean(m.profiles?.away?.is_b2b))

    const mo = m.market_odds || {}
    const ftBase = m.fair_lines?.ft_total || m.base_lines?.ft_total || '59.5'
    const h1Base = m.fair_lines?.h1_total || m.base_lines?.h1_total || '29.5'
    const ttBase = m.base_lines?.tt_total || '29.5'

    const manTot = m.market_total ?? mo.total_line
    if (manTot != null) {
      setTotLine(Number(manTot).toFixed(1))
      setOddsTotOver(m.odds_over ? String(m.odds_over) : (mo.consensus_total_odds?.[0] ? String(mo.consensus_total_odds[0]) : ''))
      setOddsTotUnder(m.odds_under ? String(m.odds_under) : (mo.consensus_total_odds?.[1] ? String(mo.consensus_total_odds[1]) : ''))
    } else {
      setTotLine(ftBase)
      setOddsTotOver('')
      setOddsTotUnder('')
    }

    const manSp = m.market_spread ?? mo.spread_line
    const fairSp = m.fair_lines?.ft_hcp?.line
    if (manSp != null) {
      const spN = Number(manSp)
      setFtHcpLine(`${spN >= 0 ? '+' : ''}${spN.toFixed(1)}`)
      setOddsFtHcpHome(m.odds_spread_home ? String(m.odds_spread_home) : (mo.consensus_spread_odds?.[0] ? String(mo.consensus_spread_odds[0]) : ''))
      setOddsFtHcpAway(m.odds_spread_away ? String(m.odds_spread_away) : (mo.consensus_spread_odds?.[1] ? String(mo.consensus_spread_odds[1]) : ''))
    } else if (fairSp != null) {
      const spN = Number(fairSp)
      setFtHcpLine(`${spN >= 0 ? '+' : ''}${spN.toFixed(1)}`)
      setOddsFtHcpHome('')
      setOddsFtHcpAway('')
    } else {
      setFtHcpLine('-2.5')
      setOddsFtHcpHome('')
      setOddsFtHcpAway('')
    }

    if (mo.p1_total_line != null && mo.p1_consensus_total_odds?.length >= 2) {
      setH1TotLine(Number(mo.p1_total_line).toFixed(1))
      setOddsH1Over(String(mo.p1_consensus_total_odds[0]))
      setOddsH1Under(String(mo.p1_consensus_total_odds[1]))
    } else {
      setH1TotLine(h1Base)
      setOddsH1Over('')
      setOddsH1Under('')
    }

    if (mo.p1_spread_line != null && mo.p1_consensus_spread_odds?.length >= 2) {
      const sp1 = Number(mo.p1_spread_line)
      setH1HcpLine(`${sp1 >= 0 ? '+' : ''}${sp1.toFixed(1)}`)
      setOddsH1HcpHome(String(mo.p1_consensus_spread_odds[0]))
      setOddsH1HcpAway(String(mo.p1_consensus_spread_odds[1]))
    } else {
      setH1HcpLine('-1.5')
      setOddsH1HcpHome('')
      setOddsH1HcpAway('')
    }

    const ml = mo.consensus_h2h_odds || m.market_ml_odds || []
    if (ml.length >= 3) {
      setOddsRegHome(String(ml[0]))
      setOddsRegDraw(String(ml[1]))
      setOddsRegAway(String(ml[2]))
    } else {
      setOddsRegHome('')
      setOddsRegDraw('')
      setOddsRegAway('')
    }

    const dnb = mo.dnb_consensus_odds || (ml.length === 2 ? ml : [])
    if (dnb.length >= 2) {
      setOddsDnbHome(String(dnb[0]))
      setOddsDnbAway(String(dnb[1]))
    } else {
      setOddsDnbHome('')
      setOddsDnbAway('')
    }

    const ttDisp = pickTeamTotalDisplay(m.team_totals_ou, m.fair_lines, manTot, manSp)
    setHomeTtLine(ttDisp?.home?.line || ttBase)
    setAwayTtLine(ttDisp?.away?.line || ttBase)
    setOddsHomeTtOver('')
    setOddsHomeTtUnder('')
    setOddsAwayTtOver('')
    setOddsAwayTtUnder('')
    setOddsHtftHH('')
    setOddsHtftAA('')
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
    return <div className="loading">Loading European Handball Engine…</div>
  }

  if (!rankingsPayload || teams.length === 0) {
    return (
      <div className="empty-state">
        <p>Handball HB-Index data not synced yet. Run <code>python handball/run_handball_daily.py</code> to generate data.</p>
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
    if (boardFilter === 'dc80') {
      const dc = m.double_chance || {}
      return Math.max(dc['1X'] ?? 0, dc['X2'] ?? 0) >= 0.80
    }
    if (boardFilter === 'reg70') {
      const reg = m.reg_60m || {}
      return Math.max(reg.home ?? 0, reg.away ?? 0) >= 0.70
    }
    if (boardFilter === 'htft70') {
      const hf = m.ht_ft || {}
      return Math.max(hf['H/H'] ?? 0, hf['A/A'] ?? 0) >= 0.70
    }
    if (boardFilter === 'h1_hcp75') {
      const bh1 = getBestReasonableHcp(m.h1_handicaps, 0.75, 0.96)
      return (bh1?.prob ?? 0) >= 0.75
    }
    if (boardFilter === 'ft_hcp80') {
      const bft = getBestReasonableHcp(m.ft_handicaps, 0.80, 0.96)
      return (bft?.prob ?? 0) >= 0.80
    }
    if (boardFilter === 'tt75') {
      const baseT = (baselines[m.league]?.reg_gf_per_game) ?? 29.5
      const btt = getBestTeamTotal(m.team_totals_ou, baseT)
      return (btt?.prob ?? 0) >= 0.75
    }
    if (boardFilter === 'ft_ou65') {
      const ln = m.base_lines?.ft_total || '59.5'
      const o = m.ft_totals_ou?.[ln]
      return o && Math.max(o.over ?? 0, o.under ?? 0) >= 0.65
    }
    if (boardFilter === 'h1_ou65') {
      const ln = m.base_lines?.h1_total || '29.5'
      const o = m.h1_totals_ou?.[ln]
      return o && Math.max(o.over ?? 0, o.under ?? 0) >= 0.65
    }
    return true
  })

  return (
    <div className="trank-wrapper">
      {/* Header Card */}
      <div className="trank-header-card">
        <div className="trank-title-block">
          <h2>Blowrout HB-Index — European Handball Engine</h2>
          <p>
            {rankingsPayload.total_matches_indexed?.toLocaleString()} matches indexed through {rankingsPayload.latest_match_date} ·{' '}
            {teams.length} teams across {availableLeagues.length} leagues · Ridge SRS + Analytic Student-t &amp; Correlated 2-Half MC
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
            HB-Index Rankings
          </button>
        </div>
      </div>

      {/* Category & League Filter Bar */}
      {subTab !== 'calculator' && (
        <div className="trank-filters" style={{ marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
          {REGION_TABS.map(rt => (
            <button
              key={rt.id}
              className={`trank-tab ${regionFilter === rt.id ? 'active' : ''}`}
              onClick={() => {
                setRegionFilter(rt.id)
                if (leagueFilter !== 'ALL' && !matchesCategory(leagueFilter, '', rt.id)) {
                  setLeagueFilter('ALL')
                }
              }}
            >
              {rt.label}
            </button>
          ))}
          <select className="control-select" value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}>
            <option value="ALL">
              All Leagues ({availableLeagues.filter(lg => matchesCategory(lg, '', regionFilter)).length})
            </option>
            {availableLeagues
              .filter(lg => matchesCategory(lg, '', regionFilter))
              .map(lg => (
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
                  ? `Upcoming Handball Fixtures (${boardMatchesToShow.length})`
                  : `Latest Graded Handball Slate (${(gradeSummary.dates || []).join(', ')})`}
              </h2>
              {effectiveSource === 'upcoming' ? (
                <p>
                  Starter Markets: 60m 3-Way / Double Chance · 1H Total O/U &amp; 1H Handicaps · Team Totals · HT/FT Double · FT Alt Handicaps
                </p>
              ) : (
                gradeSummary.evaluated > 0 && (
                  <p>
                    Zero-Lookahead Verification ({gradeSummary.evaluated} games): Reg <b>{gradeSummary.reg_fav_accuracy_pct}%</b>
                    {gradeSummary.dnb_accuracy_pct != null && ` · DNB ${gradeSummary.dnb_accuracy_pct}%`}
                    {gradeSummary.strong_n > 0 && ` · STRONG ${gradeSummary.strong_accuracy_pct}% (${gradeSummary.strong_n})`}
                    {gradeSummary.dc80_accuracy_pct != null && ` · DC >=80%: ${gradeSummary.dc80_accuracy_pct}% (${gradeSummary.dc80_n})`}
                    {gradeSummary.reg70_accuracy_pct != null && ` · Reg >=70%: ${gradeSummary.reg70_accuracy_pct}% (${gradeSummary.reg70_n})`}
                    {gradeSummary.htft70_accuracy_pct != null && ` · HT/FT >=70%: ${gradeSummary.htft70_accuracy_pct}% (${gradeSummary.htft70_n})`}
                    {gradeSummary.ft_ou65_accuracy_pct != null && ` · FT O/U >=65%: ${gradeSummary.ft_ou65_accuracy_pct}%`}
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
                title="Stack STRONG consensus tier (OOS: 92.8% DNB) with any market filter"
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
                  <th className="trank-th">League / Date</th>
                  <th className="trank-th">Matchup (Away @ Home)</th>
                  <th className="trank-th" title="60m Regulation 3-Way (Away / Draw / Home) & Best Double Chance">60m Reg &amp; DC</th>
                  <th className="trank-th" title="Expected FT Goals, Score & 1st Half Expected">Exp Goals (1H)</th>
                  <th className="trank-th" title="Match FT O/U & 1st Half O/U Base Line Probabilities">FT &amp; 1H Totals</th>
                  <th className="trank-th" title="Market-Implied (Mkt O/U ± Hcp)/2 or Fair ~50/50 Team Totals (Conviction Spot when TT >=75% active)">Team Totals</th>
                  <th className="trank-th" title="High-Conviction FT Alt Handicap, 1H Handicap & HT/FT Double">Hcp / 1H / HT-FT</th>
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
                  const dc = m.double_chance || {}
                  const dcBest = Math.max(dc['1X'] ?? 0, dc['X2'] ?? 0)
                  const dcLabel = (dc['1X'] ?? 0) >= (dc['X2'] ?? 0) ? '1X' : 'X2'

                  const evT = m.market_eval?.total
                  const balFt = (!evT && boardFilter !== 'ft_ou65')
                    ? (m.fair_lines?.ft_total ? { line: m.fair_lines.ft_total, ...(m.fair_lines.ft_total_probs || {}) } : pickBalancedOu(m.ft_totals_ou))
                    : null
                  const ftLn = evT ? String(evT.line) : (balFt ? balFt.line : (m.base_lines?.ft_total || '59.5'))
                  const ftOu = evT
                    ? { over: evT.over_prob, under: evT.under_prob }
                    : (balFt ? { over: balFt.over, under: balFt.under } : (m.ft_totals_ou?.[ftLn] || {}))
                  const ftOv = (ftOu.over ?? 0.5) >= (ftOu.under ?? 0.5)
                  const ftP = Math.max(ftOu.over ?? 0, ftOu.under ?? 0)
                  const ftBookOdd = evT ? (ftOv ? evT.over_odd : evT.under_odd) : null

                  const ev1h = m.market_eval?.p1_total
                  const balH1 = (!ev1h && boardFilter !== 'h1_ou65')
                    ? (m.fair_lines?.h1_total ? { line: m.fair_lines.h1_total, ...(m.fair_lines.h1_total_probs || {}) } : pickBalancedOu(m.h1_totals_ou))
                    : null
                  const h1Ln = ev1h ? String(ev1h.line) : (balH1 ? balH1.line : (m.base_lines?.h1_total || '29.5'))
                  const h1Ou = ev1h
                    ? { over: ev1h.over_prob, under: ev1h.under_prob }
                    : (balH1 ? { over: balH1.over, under: balH1.under } : (m.h1_totals_ou?.[h1Ln] || {}))
                  const h1Ov = (h1Ou.over ?? 0.5) >= (h1Ou.under ?? 0.5)
                  const h1P = Math.max(h1Ou.over ?? 0, h1Ou.under ?? 0)
                  const h1BookOdd = ev1h ? (h1Ov ? ev1h.over_odd : ev1h.under_odd) : null

                  const baseT = baselines[m.league]?.reg_gf_per_game ?? 29.5
                  const bestTt = getBestTeamTotal(m.team_totals_ou, baseT)

                  const evS = m.market_eval?.spread
                  const isAltFtHcp = boardFilter === 'ft_hcp80'
                  const balFtHcp = m.fair_lines?.ft_hcp || pickBalancedHcp(m.ft_handicaps)
                  const bestFtHcp = isAltFtHcp
                    ? getBestReasonableHcp(m.ft_handicaps, 0.78, 0.90)
                    : (evS
                        ? ((evS.home_cover >= evS.away_cover)
                            ? { side: 'H', line: evS.line, prob: evS.home_cover, odd: evS.home_odd, isMkt: true }
                            : { side: 'A', line: -evS.line, prob: evS.away_cover, odd: evS.away_odd, isMkt: true })
                        : (balFtHcp
                            ? ((balFtHcp.home_cover >= balFtHcp.away_cover)
                                ? { side: 'H', line: balFtHcp.line, prob: balFtHcp.home_cover, isMkt: false }
                                : { side: 'A', line: -balFtHcp.line, prob: balFtHcp.away_cover, isMkt: false })
                            : getBestReasonableHcp(m.ft_handicaps, 0.78, 0.90)))

                  const evS1 = m.market_eval?.p1_spread
                  const bestH1Hcp = (boardFilter !== 'h1_hcp75' && evS1)
                    ? ((evS1.home_cover >= evS1.away_cover)
                        ? { side: 'H', line: evS1.line, prob: evS1.home_cover, odd: evS1.home_odd, isMkt: true }
                        : { side: 'A', line: -evS1.line, prob: evS1.away_cover, odd: evS1.away_odd, isMkt: true })
                    : getBestReasonableHcp(m.h1_handicaps, 0.72, 0.88)

                  const hf = m.ht_ft || {}
                  const hfPick = (hf['H/H'] ?? 0) >= (hf['A/A'] ?? 0) ? 'H/H' : 'A/A'
                  const hfProb = Math.max(hf['H/H'] ?? 0, hf['A/A'] ?? 0)

                  const mktTotal = m.market_total ?? m.market_odds?.total_line
                  const mktSpread = m.market_spread ?? m.market_odds?.spread_line
                  const mktMl = m.market_ml_odds || m.market_odds?.consensus_h2h_odds
                  const mktDnb = m.market_odds?.dnb_consensus_odds
                  const ttDisp = boardFilter === 'tt75'
                    ? null
                    : pickTeamTotalDisplay(m.team_totals_ou, m.fair_lines, mktTotal, mktSpread)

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
                          HB: {ap?.hb_index?.toFixed(0)} vs {hp?.hb_index?.toFixed(0)} · Elo: {ap?.elo?.toFixed(0)} / {hp?.elo?.toFixed(0)}
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          <span className={m.pick_side === 'away' && (reg.away ?? 0) >= 0.70 ? 'trank-pos-hi trank-bold' : ''}>
                            {(reg.away * 100).toFixed(0)}%
                          </span>
                          {' / '}
                          <span>{(reg.draw * 100).toFixed(0)}%</span>
                          {' / '}
                          <span className={m.pick_side === 'home' && (reg.home ?? 0) >= 0.70 ? 'trank-pos-hi trank-bold' : ''}>
                            {(reg.home * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="trank-subpct">
                          <span className={dcBest >= 0.80 ? 'trank-pos-hi trank-bold' : ''}>{dcLabel} {(dcBest * 100).toFixed(0)}%</span>
                          {' · '}
                          DNB {m.pick_side === 'home' ? `${(m.p_home_win * 100).toFixed(0)}%` : `${(m.p_away_win * 100).toFixed(0)}%`}
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div className="trank-bold">{m.expected_total?.toFixed(1)}</div>
                        <div className="trank-subpct">
                          {m.expected_away_goals?.toFixed(1)}-{m.expected_home_goals?.toFixed(1)} · 1H {m.expected_1h_total?.toFixed(1)}
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          <span style={{ fontSize: 10, color: evT ? '#38bdf8' : '#94a3b8', marginRight: 3 }}>{evT ? 'Mkt' : 'Fair'}</span>
                          FT {ftOv ? 'O' : 'U'}{ftLn}{' '}
                          <span className={ftP >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>{(ftP * 100).toFixed(0)}%</span>
                          {ftBookOdd && <span className="trank-subpct"> @{ftBookOdd}</span>}
                        </div>
                        <div className="trank-subpct">
                          {ev1h ? 'Mkt ' : ''}1H {h1Ov ? 'O' : 'U'}{h1Ln}{' '}
                          <span className={h1P >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>{(h1P * 100).toFixed(0)}%</span>
                          {h1BookOdd ? ` @${h1BookOdd}` : ''}
                        </div>
                      </td>
                      <td className="trank-td trank-mono">
                        {ttDisp && ttDisp.away && ttDisp.home ? (() => {
                          const aOv = (ttDisp.away.over ?? 0.5) >= (ttDisp.away.under ?? 0.5)
                          const aP = Math.max(ttDisp.away.over ?? 0, ttDisp.away.under ?? 0)
                          const hOv = (ttDisp.home.over ?? 0.5) >= (ttDisp.home.under ?? 0.5)
                          const hP = Math.max(ttDisp.home.over ?? 0, ttDisp.home.under ?? 0)
                          return (
                            <div>
                              <div>
                                <span style={{ fontSize: 10, color: ttDisp.mode === 'Imp' ? '#a78bfa' : '#94a3b8', marginRight: 3 }}>
                                  {ttDisp.mode}
                                </span>
                                A {aOv ? 'O' : 'U'}{ttDisp.away.line}{' '}
                                <span className={aP >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>{(aP * 100).toFixed(0)}%</span>
                                {' · '}
                                H {hOv ? 'O' : 'U'}{ttDisp.home.line}{' '}
                                <span className={hP >= 0.65 ? 'trank-pos-hi trank-bold' : ''}>{(hP * 100).toFixed(0)}%</span>
                              </div>
                              <div className="trank-subpct">
                                A {m.expected_away_goals?.toFixed(1)} · H {m.expected_home_goals?.toFixed(1)}
                              </div>
                            </div>
                          )
                        })() : bestTt ? (
                          <div>
                            <div>
                              {bestTt.side === 'A' ? 'Away' : 'Home'} {bestTt.dir}{bestTt.line}{' '}
                              <span className={bestTt.prob >= 0.75 ? 'trank-pos-hi trank-bold' : ''}>{(bestTt.prob * 100).toFixed(0)}%</span>
                            </div>
                            <div className="trank-subpct">
                              A {m.expected_away_goals?.toFixed(1)} · H {m.expected_home_goals?.toFixed(1)}
                            </div>
                          </div>
                        ) : '—'}
                      </td>
                      <td className="trank-td trank-mono">
                        <div>
                          {bestFtHcp && (
                            <span className={bestFtHcp.prob >= 0.80 ? 'trank-pos-hi trank-bold' : ''}>
                              {bestFtHcp.isMkt ? 'Mkt ' : ''}{bestFtHcp.side}{bestFtHcp.line >= 0 ? '+' : ''}{bestFtHcp.line.toFixed(1)} {(bestFtHcp.prob * 100).toFixed(0)}%
                              {bestFtHcp.odd ? ` @${bestFtHcp.odd}` : ''}
                            </span>
                          )}
                          {' · '}
                          <span className={hfProb >= 0.70 ? 'trank-pos-hi trank-bold' : ''}>
                            {hfPick} {(hfProb * 100).toFixed(0)}%
                          </span>
                        </div>
                        {bestH1Hcp && (
                          <div className="trank-subpct">
                            1H {bestH1Hcp.isMkt ? 'Mkt ' : ''}{bestH1Hcp.side}{bestH1Hcp.line >= 0 ? '+' : ''}{bestH1Hcp.line.toFixed(1)} {(bestH1Hcp.prob * 100).toFixed(0)}%
                            {bestH1Hcp.odd ? ` @${bestH1Hcp.odd}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="trank-td">
                        <span className={`trank-tier-pill ${m.alignment === 'STRONG' ? 'trank-tier-s' : (m.alignment === 'LEAN' ? 'trank-tier-b' : '')}`}>
                          {m.alignment}
                        </span>
                      </td>
                      <td className="trank-td trank-mono">
                        {act ? (
                          <div>
                            <div className={act.reg_fav_hit ? 'trank-pos-hi trank-bold' : 'trank-neg'}>
                              {act.reg_away}-{act.reg_home} {act.outcome_type !== 'REG' ? act.outcome_type : ''} {act.reg_fav_hit ? '✓' : '✗'}
                            </div>
                            <div className="trank-subpct">
                              1H: {act.h1_away}-{act.h1_home} ({act.h1_total}) · FT: {act.total_reg}
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'center' }}>
                            {m.top_play && Number(m.top_play.ev_pct) >= 2.5 && (
                              <span className="trank-tier-pill trank-tier-s" style={{ fontSize: 10 }}>
                                +{Number(m.top_play.ev_pct).toFixed(1)}% {m.top_play.market} @{m.top_play.book_odd}
                              </span>
                            )}
                            {(mktTotal != null || mktSpread != null || (mktMl && mktMl.length >= 2) || (mktDnb && mktDnb.length >= 2)) && (
                              <span className="trank-subpct">
                                {mktMl && mktMl.length >= 3
                                  ? `1X2 ${mktMl[0]}/${mktMl[1]}/${mktMl[2]}`
                                  : (mktDnb && mktDnb.length >= 2 ? `DNB ${mktDnb[1]}/${mktDnb[0]}` : (mktMl && mktMl.length === 2 ? `ML ${mktMl[1]}/${mktMl[0]}` : ''))}
                                {mktTotal != null ? ` · O/U ${mktTotal}` : ''}
                                {mktSpread != null ? ` · Hcp ${mktSpread >= 0 ? '+' : ''}${mktSpread}` : ''}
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
            <div className="darts-card-title">Handball Matchup Setup &amp; Pre-Game Profile</div>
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
                      {t.team_name || t.team} ({Number(t.hb_index).toFixed(0)})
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
                      {t.team_name || t.team} ({Number(t.hb_index).toFixed(0)})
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
                  ['HB-Index / Elo', `${Number(homeTeamObj.hb_index).toFixed(1)} / ${Number(homeTeamObj.elo).toFixed(0)}`, `${Number(awayTeamObj.hb_index).toFixed(1)} / ${Number(awayTeamObj.elo).toFixed(0)}`],
                  ['Season Win% / 60m Reg%', `${fmtNum(homeTeamObj.win_pct, 1, '%')} / ${fmtNum(homeTeamObj.reg_win_pct, 1, '%')}`, `${fmtNum(awayTeamObj.win_pct, 1, '%')} / ${fmtNum(awayTeamObj.reg_win_pct, 1, '%')}`],
                  ['Reg Offense / Defense (60m)', `${fmtNum(homeTeamObj.att_reg, 2)} / ${fmtNum(homeTeamObj.def_reg, 2)}`, `${fmtNum(awayTeamObj.att_reg, 2)} / ${fmtNum(awayTeamObj.def_reg, 2)}`],
                  ['1H GF/GA · 2H GF/GA', `${fmtNum(homeTeamObj.h1_gf, 1)}/${fmtNum(homeTeamObj.h1_ga, 1)} · ${fmtNum(homeTeamObj.h2_gf, 1)}/${fmtNum(homeTeamObj.h2_ga, 1)}`, `${fmtNum(awayTeamObj.h1_gf, 1)}/${fmtNum(awayTeamObj.h1_ga, 1)} · ${fmtNum(awayTeamObj.h2_gf, 1)}/${fmtNum(awayTeamObj.h2_ga, 1)}`],
                  ['Ridge SRS Net Margin', homeTeamObj.ridge_net != null ? `${homeTeamObj.ridge_net >= 0 ? '+' : ''}${Number(homeTeamObj.ridge_net).toFixed(2)}` : '—', awayTeamObj.ridge_net != null ? `${awayTeamObj.ridge_net >= 0 ? '+' : ''}${Number(awayTeamObj.ridge_net).toFixed(2)}` : '—'],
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
                <div className="darts-kpi-lbl">{homeTeamObj.team} 60m Reg</div>
                <div className="darts-kpi-val">{(projection.reg_60m.home * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds.reg_home.toFixed(2)} ({decimalToAmerican(projection.fair_odds.reg_home)}) · 1X {(projection.double_chance['1X'] * 100).toFixed(0)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">{awayTeamObj.team} 60m Reg</div>
                <div className="darts-kpi-val">{(projection.reg_60m.away * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds.reg_away.toFixed(2)} ({decimalToAmerican(projection.fair_odds.reg_away)}) · X2 {(projection.double_chance['X2'] * 100).toFixed(0)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">60m Draw / DNB</div>
                <div className="darts-kpi-val">{(projection.reg_60m.draw * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">Draw {projection.fair_odds.reg_draw.toFixed(2)} · DNB {(projection.p_home_win * 100).toFixed(0)}%/{(projection.p_away_win * 100).toFixed(0)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected FT Total</div>
                <div className="darts-kpi-val">{projection.expected_total.toFixed(2)}</div>
                <div className="darts-kpi-sub">{projection.expected_home_goals.toFixed(1)} - {projection.expected_away_goals.toFixed(1)} · O{totLine}: {((lookupOuProb(projection.ft_totals_ou, totLine)?.over ?? 0) * 100).toFixed(1)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected 1st Half</div>
                <div className="darts-kpi-val">{projection.expected_1h_total.toFixed(2)}</div>
                <div className="darts-kpi-sub">O{h1TotLine}: {((lookupOuProb(projection.h1_totals_ou, h1TotLine)?.over ?? 0) * 100).toFixed(1)}% · 1H Margin {projection.expected_1h_margin >= 0 ? '+' : ''}{projection.expected_1h_margin.toFixed(1)}</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">HT/FT Double</div>
                <div className="darts-kpi-val">
                  {(Math.max(projection.ht_ft['H/H'], projection.ht_ft['A/A']) * 100).toFixed(1)}%
                </div>
                <div className="darts-kpi-sub">H/H {(projection.ht_ft['H/H'] * 100).toFixed(0)}% · A/A {(projection.ht_ft['A/A'] * 100).toFixed(0)}%</div>
              </div>
            </div>
          </div>

          <div className="darts-card">
            <div className="darts-card-title">Sportsbook Fair-Odds &amp; EV Edge Scanner</div>
            <p className="darts-help">
              Enter decimal (e.g. <code>1.90</code>) or American (e.g. <code>-115</code>, <code>+145</code>) odds across Starter Handball Markets to compute EV% and Quarter-Kelly stake.
            </p>

            <div className="darts-odds-grid">
              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Draw No Bet (DNB)</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`${homeTeamObj.team} DNB`} value={oddsDnbHome} onChange={e => setOddsDnbHome(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayTeamObj.team} DNB`} value={oddsDnbAway} onChange={e => setOddsDnbAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">60m Regulation (1-X-2)</div>
                <div className="darts-odds-row" style={{ gridTemplateColumns: '1fr 0.8fr 1fr' }}>
                  <input className="darts-input" placeholder={`${homeTeamObj.team} 1`} value={oddsRegHome} onChange={e => setOddsRegHome(e.target.value)} />
                  <input className="darts-input" placeholder="Draw X" value={oddsRegDraw} onChange={e => setOddsRegDraw(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayTeamObj.team} 2`} value={oddsRegAway} onChange={e => setOddsRegAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  FT Alt Handicap (Home)
                  <select className="darts-mini-select" value={ftHcpLine} onChange={e => setFtHcpLine(e.target.value)}>
                    {[...new Set([ftHcpLine, ...FT_HCP_SPREADS.map(sp => `${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`)])].sort((a, b) => Number(a) - Number(b)).map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home ${ftHcpLine}`} value={oddsFtHcpHome} onChange={e => setOddsFtHcpHome(e.target.value)} />
                  <input className="darts-input" placeholder={`Away ${(-Number(ftHcpLine) >= 0 ? '+' : '') + (-Number(ftHcpLine)).toFixed(1)}`} value={oddsFtHcpAway} onChange={e => setOddsFtHcpAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  1H Handicap (Home)
                  <select className="darts-mini-select" value={h1HcpLine} onChange={e => setH1HcpLine(e.target.value)}>
                    {[...new Set([h1HcpLine, ...H1_HCP_SPREADS.map(sp => `${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`)])].sort((a, b) => Number(a) - Number(b)).map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`1H Home ${h1HcpLine}`} value={oddsH1HcpHome} onChange={e => setOddsH1HcpHome(e.target.value)} />
                  <input className="darts-input" placeholder={`1H Away ${(-Number(h1HcpLine) >= 0 ? '+' : '') + (-Number(h1HcpLine)).toFixed(1)}`} value={oddsH1HcpAway} onChange={e => setOddsH1HcpAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  FT Match Total O/U
                  <select className="darts-mini-select" value={totLine} onChange={e => setTotLine(e.target.value)}>
                    {[...new Set([totLine, ...FT_TOTAL_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`FT Over ${totLine}`} value={oddsTotOver} onChange={e => setOddsTotOver(e.target.value)} />
                  <input className="darts-input" placeholder={`FT Under ${totLine}`} value={oddsTotUnder} onChange={e => setOddsTotUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  1st Half Total O/U
                  <select className="darts-mini-select" value={h1TotLine} onChange={e => setH1TotLine(e.target.value)}>
                    {[...new Set([h1TotLine, ...H1_TOTAL_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`1H Over ${h1TotLine}`} value={oddsH1Over} onChange={e => setOddsH1Over(e.target.value)} />
                  <input className="darts-input" placeholder={`1H Under ${h1TotLine}`} value={oddsH1Under} onChange={e => setOddsH1Under(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {homeTeamObj.team} Team Total
                  <select className="darts-mini-select" value={homeTtLine} onChange={e => setHomeTtLine(e.target.value)}>
                    {[...new Set([homeTtLine, ...TEAM_TOTAL_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home O ${homeTtLine}`} value={oddsHomeTtOver} onChange={e => setOddsHomeTtOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Home U ${homeTtLine}`} value={oddsHomeTtUnder} onChange={e => setOddsHomeTtUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {awayTeamObj.team} Team Total
                  <select className="darts-mini-select" value={awayTtLine} onChange={e => setAwayTtLine(e.target.value)}>
                    {[...new Set([awayTtLine, ...TEAM_TOTAL_LINES])].sort((a, b) => Number(a) - Number(b)).map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Away O ${awayTtLine}`} value={oddsAwayTtOver} onChange={e => setOddsAwayTtOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Away U ${awayTtLine}`} value={oddsAwayTtUnder} onChange={e => setOddsAwayTtUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">HT/FT Double (60m)</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`H/H (${homeTeamObj.team})`} value={oddsHtftHH} onChange={e => setOddsHtftHH(e.target.value)} />
                  <input className="darts-input" placeholder={`A/A (${awayTeamObj.team})`} value={oddsHtftAA} onChange={e => setOddsHtftAA(e.target.value)} />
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
                  {FT_TOTAL_LINES.slice(4, 11).map(l => {
                    const v = projection.ft_totals_ou[l]
                    return (
                      <div key={`ft-${l}`} className="darts-quick-row">
                        <span>FT {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {H1_TOTAL_LINES.slice(2, 8).map(l => {
                    const v = projection.h1_totals_ou[l]
                    return (
                      <div key={`h1-${l}`} className="darts-quick-row">
                        <span>1H {l}</span>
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

      {/* TAB 3: HB-INDEX POWER RANKINGS */}
      {subTab === 'power' && (
        <>
          <div className="trank-filters">
            <input
              type="text"
              className="trank-search"
              placeholder="Search team (e.g. Magdeburg, Fuchse Berlin, PSG, Aalborg, Gyori)..."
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
                  <Th col="rank" label="#" title="Overall HB-Index Rank" />
                  <Th col="team_name" label="TEAM" title="Team Name & League" />
                  <Th col="matches_played" label="GP" title="Indexed Games Played" />
                  <Th col="hb_index" label="HB-INDEX" title="Composite Elo + Net Goals + Ridge SRS Strength" />
                  <Th col="elo" label="ELO" title="Zero-Lookahead Elo Rating" />
                  <Th col="reg_win_pct" label="REG%" title="Season 60m Regulation Win Percentage" />
                  <Th col="att_reg" label="ATT 60m" title="Venue-Neutral Regulation Goals For" />
                  <Th col="def_reg" label="DEF 60m" title="Venue-Neutral Regulation Goals Allowed" />
                  <Th col="h1_share_off" label="1H OFF%" title="1st Half Share of Goals Scored" />
                  <Th col="ridge_net" label="RIDGE NET" title="Opponent-Adjusted Ridge SRS Net Margin" />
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
                    <td className="trank-td trank-mono trank-bold" style={{ color: '#38bdf8' }}>{fmtNum(t.hb_index, 1)}</td>
                    <td className="trank-td trank-mono trank-bold">{fmtNum(t.elo, 0)}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.reg_win_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.att_reg, 2)}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.def_reg, 2)}</td>
                    <td className="trank-td trank-mono">{fmtNum(t.h1_share_off, 1, '%')}</td>
                    <td className={`trank-td trank-mono ${(t.ridge_net ?? 0) >= 0.5 ? 'trank-pos-hi' : ((t.ridge_net ?? 0) <= -0.5 ? 'trank-neg' : '')}`}>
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
