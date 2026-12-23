import { useState, useEffect, useMemo } from 'react'
import { fetchFibaTrankRatings, fetchPredictions } from '../api'
import { evalOverPreset, evalBothUnd, evalWfUnd } from '../utils'

const DEFAULT_ASC_COLS = new Set(['rank', 'league_rank', 'adj_d', 'opp_ts_pct', 'tov_pct', 'vol', 'team_mae'])

function tierBadgeClass(tier) {
  if (tier === 'TIER_S') return 'trank-tier-s'
  if (tier === 'TIER_A') return 'trank-tier-a'
  if (tier === 'TIER_B') return 'trank-tier-b'
  return ''
}

function fmtNum(v, d = 1, suffix = '') {
  if (v == null || Number.isNaN(Number(v))) return '—'
  return `${Number(v).toFixed(d)}${suffix}`
}

function normTeam(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export default function FibaTrankDashboard({ todayPredictions = [], selectedDate = '', availableDates = [] }) {
  const [payload, setPayload] = useState(null)
  const [loading, setLoading] = useState(true)
  const [poolFilter, setPoolFilter] = useState('FIBA') // 'FIBA' | 'NCAA_D1' | 'NCAA_D2' | 'all'
  const [genderFilter, setGenderFilter] = useState('all') // 'all' | 'men' | 'women'
  const [leagueFilter, setLeagueFilter] = useState('all')
  const [tierFilter, setTierFilter] = useState('all')
  const [minGames, setMinGames] = useState(5)
  const [dateFilter, setDateFilter] = useState('all')
  const [datePredsCache, setDatePredsCache] = useState({})
  const [dateLoading, setDateLoading] = useState(false)
  const [overPreset, setOverPreset] = useState('all') // 'all' | 'ovr_low_tov' | 'both_ovr_70' | 'low_tov'
  const [underPreset, setUnderPreset] = useState('all') // 'all' | '60' | '70'
  const [search, setSearch] = useState('')
  const [sortCol, setSortCol] = useState('net_rtg')
  const [sortDir, setSortDir] = useState('desc')
  const [tab, setTab] = useState('all') // 'all' | 'efficiency' | 'four_factors' | 'betting'

  useEffect(() => {
    let alive = true
    setLoading(true)
    fetchFibaTrankRatings()
      .then(data => {
        if (!alive) return
        setPayload(data)
        setLoading(false)
      })
      .catch(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [])

  const handleSort = (col) => {
    if (sortCol === col) {
      setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortCol(col)
      setSortDir(DEFAULT_ASC_COLS.has(col) ? 'asc' : 'desc')
    }
  }

  useEffect(() => {
    if (dateFilter === 'all') return
    if (dateFilter === selectedDate && todayPredictions.length > 0) return
    if (datePredsCache[dateFilter]) return
    let alive = true
    setDateLoading(true)
    fetchPredictions(dateFilter, 'basketball')
      .then(res => {
        if (!alive) return
        setDatePredsCache(prev => ({ ...prev, [dateFilter]: res?.predictions || [] }))
        setDateLoading(false)
      })
      .catch(() => {
        if (!alive) return
        setDatePredsCache(prev => ({ ...prev, [dateFilter]: [] }))
        setDateLoading(false)
      })
    return () => { alive = false }
  }, [dateFilter, selectedDate, todayPredictions.length, datePredsCache])

  const activeDatePreds = useMemo(() => {
    if (dateFilter === 'all') return []
    if (dateFilter === selectedDate && todayPredictions.length > 0) return todayPredictions
    return datePredsCache[dateFilter] || []
  }, [dateFilter, selectedDate, todayPredictions, datePredsCache])

  const allLeagues = payload?.leagues || []
  const leagues = useMemo(() => {
    return allLeagues.filter(l => {
      if (poolFilter !== 'all' && l.pool && l.pool !== poolFilter) return false
      if (genderFilter !== 'all' && l.gender && l.gender !== genderFilter) return false
      return true
    })
  }, [allLeagues, poolFilter, genderFilter])
  const rawTeams = payload?.teams || []

  const teamLookupByLid = useMemo(() => {
    const byLid = new Map()
    for (const t of rawTeams) {
      const lid = String(t.league_id)
      if (!byLid.has(lid)) byLid.set(lid, new Map())
      byLid.get(lid).set(normTeam(t.team), t)
    }
    return byLid
  }, [rawTeams])

  const dateMatchupMap = useMemo(() => {
    const byLid = new Map() // canonLid -> Map(normTeam -> { isHome, oppName, opp })
    const findInLid = (lid, rawName) => {
      const m = teamLookupByLid.get(lid)
      if (!m) return null
      const nk = normTeam(rawName)
      if (m.has(nk)) return m.get(nk)
      if (nk.length >= 4) {
        for (const [k, v] of m.entries()) {
          if (k.length >= 4 && (k.includes(nk) || nk.includes(k))) return v
        }
      }
      return null
    }
    for (const p of activeDatePreds) {
      const lidNum = Number(p.league_id)
      const canonLid = (lidNum >= 11600 && lidNum <= 11699)
        ? '116'
        : ((lidNum >= 42300 && lidNum <= 42399) ? '423' : (p.league_id != null ? String(p.league_id) : ''))
      if (!canonLid) continue
      if (!byLid.has(canonLid)) byLid.set(canonLid, new Map())
      const map = byLid.get(canonLid)
      const hName = p.home_team || ''
      const aName = p.away_team || ''
      const nh = normTeam(hName)
      const na = normTeam(aName)
      if (nh && !map.has(nh)) {
        map.set(nh, { isHome: true, oppName: aName, opp: findInLid(canonLid, aName) })
      }
      if (na && !map.has(na)) {
        map.set(na, { isHome: false, oppName: hName, opp: findInLid(canonLid, hName) })
      }
    }
    return byLid
  }, [activeDatePreds, teamLookupByLid])

  const getDateMatchup = (lid, teamName) => {
    const map = dateMatchupMap.get(String(lid))
    if (!map) return null
    const nt = normTeam(teamName)
    if (map.has(nt)) return map.get(nt)
    if (nt.length >= 4) {
      for (const [pn, val] of map.entries()) {
        if (pn.length >= 4 && (nt.includes(pn) || pn.includes(nt))) return val
      }
    }
    return null
  }

  const { filteredTeams, globalRankMap } = useMemo(() => {
    const q = search.trim().toLowerCase()

    // Compute global rank for the ACTIVE metric/sort across (pool, gender, minGames),
    // unaffected by date, league, edge tier, or text search filters.
    const cohort = rawTeams
      .filter(t => {
        if (poolFilter !== 'all' && t.pool && t.pool !== poolFilter) return false
        if (genderFilter !== 'all' && t.gender && t.gender !== genderFilter) return false
        if (minGames > 0 && (t.games || 0) < minGames) return false
        return true
      })
      .sort((a, b) => {
        const av = a[sortCol]
        const bv = b[sortCol]
        if (av == null && bv == null) return 0
        if (av == null) return 1
        if (bv == null) return -1
        if (typeof av === 'string' && typeof bv === 'string') {
          return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
        }
        return sortDir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av)
      })

    const rankMap = new Map()
    cohort.forEach((t, i) => {
      rankMap.set(`${t.league_id}::${t.team}`, i + 1)
    })

    const filtered = cohort.filter(t => {
      if (dateFilter !== 'all') {
        if (dateLoading) return false
        const map = dateMatchupMap.get(String(t.league_id))
        if (!map) return false
        const nt = normTeam(t.team)
        if (!map.has(nt)) {
          let subMatch = false
          if (nt.length >= 4) {
            for (const pn of map.keys()) {
              if (pn.length >= 4 && (nt.includes(pn) || pn.includes(nt))) {
                subMatch = true
                break
              }
            }
          }
          if (!subMatch) return false
        }
      }
      if (leagueFilter !== 'all' && String(t.league_id) !== leagueFilter) return false
      if (tierFilter !== 'all' && t.league_tier !== tierFilter) return false
      if (overPreset !== 'all') {
        const opp = dateFilter !== 'all' ? getDateMatchup(t.league_id, t.team)?.opp : t
        const check = evalOverPreset(t, opp, overPreset)
        if (!check?.match) return false
      }
      if (underPreset !== 'all') {
        if (underPreset === 'wf_und') {
          const opp = dateFilter !== 'all' ? getDateMatchup(t.league_id, t.team)?.opp : t
          const check = evalWfUnd(t, opp, 70)
          if (!check?.match) return false
        } else {
          const minUnd = Number(underPreset)
          if (dateFilter !== 'all') {
            const m = getDateMatchup(t.league_id, t.team)
            const check = evalBothUnd(t, m?.opp, minUnd)
            if (!check?.match) return false
          } else {
            if ((t.games || 0) < 5 || t.under_score == null || Number(t.under_score) < minUnd) return false
          }
        }
      }
      if (q) {
        const hay = `${t.team || ''} ${t.league || ''} ${t.country || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    return { filteredTeams: filtered, globalRankMap: rankMap }
  }, [rawTeams, poolFilter, genderFilter, leagueFilter, tierFilter, minGames, dateFilter, dateLoading, dateMatchupMap, overPreset, underPreset, search, sortCol, sortDir])

  if (loading) {
    return <div className="loading">📊 Loading Blowrout Index Ratings…</div>
  }

  if (!payload || !rawTeams.length) {
    return (
      <div className="empty-state">
        <div className="icon">📊</div>
        <p>Blowrout Index ratings not generated yet. Run <code>python scripts/build_fiba_trank.py</code>.</p>
      </div>
    )
  }

  const Th = ({ col, label, title }) => (
    <th
      className={`trank-th ${sortCol === col ? 'sorted' : ''}`}
      onClick={() => handleSort(col)}
      title={title}
    >
      <span>{label}</span>
      {sortCol === col && <span className="trank-arrow">{sortDir === 'asc' ? '▲' : '▼'}</span>}
    </th>
  )

  const showEff = tab === 'all' || tab === 'efficiency' || tab === 'smart_over' || tab === 'smart_under'
  const showFF = tab === 'all' || tab === 'four_factors' || tab === 'smart_over' || tab === 'smart_under'
  const showBet = tab === 'all' || tab === 'betting'
  const showOU = tab === 'all' || tab === 'smart_over' || tab === 'smart_under'
  const showWF = showOU && (poolFilter === 'FIBA' || poolFilter === 'all')

  const selectTab = (nextTab) => {
    setTab(nextTab)
    if (nextTab === 'smart_over') {
      setSortCol('over_score')
      setSortDir('desc')
    } else if (nextTab === 'smart_under') {
      setSortCol('under_score')
      setSortDir('desc')
    } else if (nextTab === 'efficiency' || nextTab === 'all') {
      if (sortCol === 'over_score' || sortCol === 'under_score' || sortCol === 'wf_over_score' || sortCol === 'wf_under_score') {
        setSortCol('net_rtg')
        setSortDir('desc')
      }
    }
  }

  return (
    <div className="trank-wrapper">
      <div className="trank-header-card">
        <div className="trank-title-block">
          <h2>📊 BLOWROUT INDEX — Team Efficiency & Four Factors</h2>
          <p>
            {filteredTeams.length} of {payload.total_teams} teams across {leagues.length} leagues
            {poolFilter === 'FIBA' && leagueFilter === 'all' && ' · Select a league for apples-to-apples intra-league comparison'}
          </p>
        </div>

        <div className="trank-tabs">
          <button className={`trank-tab ${poolFilter === 'FIBA' ? 'active' : ''}`} onClick={() => { setPoolFilter('FIBA'); setLeagueFilter('all') }}>🌍 FIBA Core</button>
          <button className={`trank-tab ${poolFilter === 'NCAA_D1' ? 'active' : ''}`} onClick={() => { setPoolFilter('NCAA_D1'); setLeagueFilter('all') }}>🏀 NCAA D1</button>
          <button className={`trank-tab ${poolFilter === 'NCAA_D2' ? 'active' : ''}`} onClick={() => { setPoolFilter('NCAA_D2'); setLeagueFilter('all') }}>🎓 NCAA D2</button>
          <button className={`trank-tab ${poolFilter === 'NBA' ? 'active' : ''}`} onClick={() => { setPoolFilter('NBA'); setLeagueFilter('all') }}>🇺🇸 NBA</button>
          <button className={`trank-tab ${poolFilter === 'all' ? 'active' : ''}`} onClick={() => { setPoolFilter('all'); setLeagueFilter('all') }}>All Pools</button>
        </div>

        <div className="trank-tabs">
          <button className={`trank-tab ${tab === 'all' ? 'active' : ''}`} onClick={() => selectTab('all')}>All Metrics</button>
          <button className={`trank-tab ${tab === 'smart_over' ? 'active' : ''}`} onClick={() => selectTab('smart_over')}>📈 Smart Over</button>
          <button className={`trank-tab ${tab === 'smart_under' ? 'active' : ''}`} onClick={() => selectTab('smart_under')}>📉 Smart Under</button>
          <button className={`trank-tab ${tab === 'efficiency' ? 'active' : ''}`} onClick={() => selectTab('efficiency')}>Efficiency</button>
          <button className={`trank-tab ${tab === 'four_factors' ? 'active' : ''}`} onClick={() => selectTab('four_factors')}>Four Factors</button>
          <button className={`trank-tab ${tab === 'betting' ? 'active' : ''}`} onClick={() => selectTab('betting')}>Betting & SDI</button>
        </div>
      </div>

      <div className="trank-filters">
        <div className="gender-toggle" style={{ display: 'inline-flex', gap: 2 }}>
          <button className={`trank-tab ${genderFilter === 'all' ? 'active' : ''}`} onClick={() => { setGenderFilter('all'); setLeagueFilter('all') }}>All</button>
          <button className={`trank-tab ${genderFilter === 'men' ? 'active' : ''}`} onClick={() => { setGenderFilter('men'); setLeagueFilter('all') }}>♂ Men</button>
          <button className={`trank-tab ${genderFilter === 'women' ? 'active' : ''}`} onClick={() => { setGenderFilter('women'); setLeagueFilter('all') }}>♀ Women</button>
        </div>

        <input
          type="text"
          className="trank-search"
          placeholder="Search team, country, or league..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />

        <select className="filter-select" value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}>
          <option value="all">All Leagues ({leagues.length})</option>
          {leagues.map(l => (
            <option key={l.league_id} value={String(l.league_id)}>
              {l.name} ({l.team_count})
            </option>
          ))}
        </select>

        <select className="filter-select" value={tierFilter} onChange={e => setTierFilter(e.target.value)}>
          <option value="all">Edge Tier: All</option>
          <option value="TIER_S">⭐ TIER S Only</option>
          <option value="TIER_A">🟢 TIER A Only</option>
          <option value="TIER_B">🟡 TIER B Only</option>
        </select>

        <select className="filter-select" value={minGames} onChange={e => setMinGames(Number(e.target.value))}>
          <option value={0}>Min Games: All</option>
          <option value={5}>Min 5 Games</option>
          <option value={8}>Min 8 Games</option>
          <option value={10}>Min 10 Games</option>
        </select>

        {availableDates.length > 0 && (
          <select
            className="filter-select"
            value={dateFilter}
            onChange={e => setDateFilter(e.target.value)}
            title="Filter teams to those playing on a specific date"
          >
            <option value="all">Date: All Teams</option>
            {availableDates.map(d => {
              const cleanDate = String(d.date || '').replace(/_v2$/i, '')
              return (
                <option key={d.date} value={d.date}>
                  {cleanDate}{d.date === selectedDate ? ' (Active)' : ''}{d.graded ? ' ✓' : ''}
                </option>
              )
            })}
          </select>
        )}

        <button
          className={`trank-tab ${overPreset !== 'all' ? 'active' : ''}`}
          onClick={() => setOverPreset(v => v === 'all' ? 'ovr_low_tov' : v === 'ovr_low_tov' ? 'ovr70_low_tov' : v === 'ovr70_low_tov' ? 'both_ovr_70' : v === 'both_ovr_70' ? 'low_tov' : v === 'low_tov' ? 'wf_ovr' : 'all')}
          style={overPreset === 'ovr_low_tov'
            ? { background: '#059669', borderColor: '#34d399', color: '#fff' }
            : overPreset === 'ovr70_low_tov'
              ? { background: '#0284c7', borderColor: '#38bdf8', color: '#fff' }
              : overPreset === 'both_ovr_70'
                ? { background: '#16a34a', borderColor: '#4ade80', color: '#fff' }
                : overPreset === 'low_tov'
                  ? { background: '#d97706', borderColor: '#fbbf24', color: '#fff' }
                  : overPreset === 'wf_ovr'
                    ? { background: '#0891b2', borderColor: '#22d3ee', color: '#fff' }
                    : {}}
          title="Cycle Over Filters: 💎 OVR60+Driver -> 🔥 OVR70+Driver -> 🚀 Both OVR>=70 -> ⚡ Driver Only -> 🧪 WF Avg OVR>=70 (Pure B-INDEX A/B) -> Off"
        >
          {overPreset === 'ovr_low_tov'
            ? '💎 OVR60 + Driver'
            : overPreset === 'ovr70_low_tov'
              ? '🔥 OVR70 + Driver'
              : overPreset === 'both_ovr_70'
                ? '🚀 Both OVR ≥ 70'
                : overPreset === 'low_tov'
                  ? (poolFilter === 'NCAA_D1' ? '⚡ OppTOV ≤ 14.7%' : poolFilter === 'NCAA_D2' ? '⚡ Pace ≥ 72' : poolFilter === 'NBA' ? '⚡ OppTOV ≥ 14%' : poolFilter === 'FIBA' ? '⚡ Low TOV (≤14.3%)' : '⚡ Pool Driver')
                  : overPreset === 'wf_ovr'
                    ? (dateFilter !== 'all' ? '🧪 WF Avg OVR ≥ 70' : '🧪 WF OVR ≥ 70')
                    : '📈 Over Filters'}
        </button>

        <button
          className={`trank-tab ${underPreset !== 'all' ? 'active' : ''}`}
          onClick={() => setUnderPreset(v => v === 'all' ? '60' : v === '60' ? '70' : v === '70' ? 'wf_und' : 'all')}
          style={underPreset === '60'
            ? { background: '#2563eb', borderColor: '#60a5fa', color: '#fff' }
            : underPreset === '70'
              ? { background: '#7c3aed', borderColor: '#a78bfa', color: '#fff' }
              : underPreset === 'wf_und'
                ? { background: '#0891b2', borderColor: '#22d3ee', color: '#fff' }
                : {}}
          title={dateFilter !== 'all'
            ? 'Cycle Under Filters: 📉 Both UND >= 60 -> 🔒 Both UND >= 70 -> 🧪 WF Avg UND >= 70 (Pure B-INDEX A/B) -> Off'
            : 'Cycle Under Filters: 📉 UND >= 60 -> 🔒 UND >= 70 -> 🧪 WF UND >= 70 (Pure B-INDEX A/B) -> Off'}
        >
          {underPreset === '60'
            ? (dateFilter !== 'all' ? '📉 Both UND ≥ 60' : '📉 UND ≥ 60')
            : underPreset === '70'
              ? (dateFilter !== 'all' ? '🔒 Both UND ≥ 70' : '🔒 UND ≥ 70')
              : underPreset === 'wf_und'
                ? (dateFilter !== 'all' ? '🧪 WF Avg UND ≥ 70' : '🧪 WF UND ≥ 70')
                : '📉 Both UND'}
        </button>
      </div>

      {dateLoading ? (
        <div className="loading">📅 Loading teams for {String(dateFilter).replace(/_v2$/i, '')}…</div>
      ) : (
      <div className="trank-table-scroll">
        <table className="trank-table">
          <thead>
            <tr>
              <th className="trank-th">#</th>
              <Th col="team" label="TEAM" title="Team Name & Competition" />
              <Th col="win_pct" label="REC" title="Current Season Win-Loss & Win %" />
              {showOU && (
                <>
                  <Th col="over_score" label="OVR IDX" title="Pool-Specific Smart Over Index (0-100) — FIBA: AdjD/AdjO/TS%/AdjT/3P% | NCAA D1: Low L8 OppTOV% & FTR + High L8 Opp3P% + Low FT% + eFG% | NCAA D2: Pace/3PA/OppTOV%/Low Opp3PRate | NBA Contrarian: Low AdjD & OppPPG + High OppTOV% + Low Opp3P%" />
                  <Th col="under_score" label="UND IDX" title="Pool-Specific Smart Under Index (0-100) — FIBA: Low AdjD/AdjO/AdjT/TS% + TOV% | NCAA D1: High L8 OppTOV%/FTR/FT% + Low eFG% & Opp3P% | NCAA D2: Slow Pace/Low 3PA/Low OppTOV%/High Opp3PRate | NBA Contrarian: High AdjD & OppPPG + Low OppTOV% + High Opp3P%" />
                  {showWF && (
                    <>
                      <Th col="wf_over_score" label="WF OVR" title="FIBA A/B Walk-Forward Over Index (0-100): 25% Low L8 Opp3P% + 25% L8 Pace + 20% Low L8 TOV% + 15% L8 Pts/G + 15% Vol" />
                      <Th col="wf_under_score" label="WF UND" title="FIBA A/B Walk-Forward Under Index (0-100): 30% High L8 Opp3P% + 25% Slow L8 Pace + 20% High L8 TOV% + 15% Low L8 Pts/G + 10% Low Vol" />
                    </>
                  )}
                </>
              )}
              {showEff && (
                <>
                  <Th col="adj_o" label="ADJO" title="Adjusted Offensive Efficiency (pts / 100 poss)" />
                  <Th col="adj_d" label="ADJD" title="Adjusted Defensive Efficiency (pts allowed / 100 poss)" />
                  <Th col="net_rtg" label="NET" title="Net Efficiency Margin (AdjO - AdjD)" />
                  <Th col="adj_t" label="ADJT" title="Adjusted Tempo (possessions per game)" />
                  <Th col="sos" label="SOS" title="Strength of Schedule" />
                  <Th col="vol" label="VOL" title="Scoring Volatility (Total Points Std Dev)" />
                </>
              )}
              {showFF && (
                <>
                  <Th col="ts_pct" label="TS%" title="True Shooting % = PTS / (2 * (FGA + 0.44 * FTA))" />
                  <Th col="opp_ts_pct" label="OPP TS%" title="Opponent True Shooting % Allowed" />
                  <Th col="efg_pct" label="EFG%" title="Effective Field Goal %" />
                  <Th col="tp_pct" label="3P%" title="3-Point Shooting %" />
                  <Th col="orb_pct" label="ORB%" title="Offensive Rebound % = ORB / (ORB + Opp DRB)" />
                  <Th col="tov_pct" label="TOV%" title="Turnover % per possession" />
                </>
              )}
              {showBet && (
                <>
                  <Th col="buffer_floor_pct" label="BUF%" title="45-Day Rolling Buffer Floor Hit Rate (Actual >= Model - 5)" />
                  <Th col="team_bias" label="±Δ BIAS" title="Mean Signed Delta (Actual - Model)" />
                  <Th col="sdi_pct" label="SDI%" title="Star Dependency Index (Top-2 scorers share %)" />
                  <Th col="creator_pct" label="CREATOR%" title="Top-1 Playmaker Offensive Share (Pts + 2.15*Ast)" />
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {filteredTeams.slice(0, 250).map((t) => {
              const displayRank = globalRankMap.get(`${t.league_id}::${t.team}`) ?? t.rank
              const netColor = t.net_rtg >= 8 ? 'trank-pos-hi' : (t.net_rtg > 0 ? 'trank-pos' : (t.net_rtg <= -8 ? 'trank-neg-hi' : 'trank-neg'))
              const sdiColor = t.sdi_risk === 'RED' ? '#ef4444' : (t.sdi_risk === 'AMBER' ? '#eab308' : '#22c55e')
              const bufColor = t.buffer_floor_pct >= 65 ? '#22c55e' : (t.buffer_floor_pct >= 50 ? '#38bdf8' : undefined)
              const matchup = dateFilter !== 'all' ? getDateMatchup(t.league_id, t.team) : null
              const oppRank = matchup?.opp
                ? (globalRankMap.get(`${matchup.opp.league_id}::${matchup.opp.team}`) ?? matchup.opp.rank)
                : null
              const oppExtra = tab === 'smart_over' && matchup?.opp?.over_score != null
                ? ` · OVR ${Number(matchup.opp.over_score).toFixed(1)}`
                : (tab === 'smart_under' && matchup?.opp?.under_score != null
                  ? ` · UND ${Number(matchup.opp.under_score).toFixed(1)}`
                  : '')

              return (
                <tr key={`${t.league_id}-${t.team}`} className="trank-row">
                  <td className="trank-td trank-rk">{displayRank}</td>
                  <td className="trank-td trank-team-cell">
                    <div className="trank-team-name">{t.team}</div>
                    {matchup && (
                      <div className="trank-opp-sub">
                        {matchup.isHome ? 'vs' : '@'} {matchup.oppName}{oppRank ? ` (#${oppRank}${oppExtra})` : ''}
                      </div>
                    )}
                    <div className="trank-league-sub">
                      {t.league_tier && t.league_tier !== 'MODEL_ONLY' && (
                        <span className={`trank-tier-pill ${tierBadgeClass(t.league_tier)}`}>
                          {t.league_tier.replace('TIER_', 'T')}
                        </span>
                      )}
                      <span>{t.league}</span>
                    </div>
                  </td>
                  <td className="trank-td trank-mono">
                    {t.wins}-{t.losses} <span className="trank-subpct">({t.win_pct.toFixed(0)}%)</span>
                  </td>
                  {showOU && (
                    <>
                      <td className="trank-td trank-mono trank-bold" style={t.over_score >= 75 ? { color: '#22c55e' } : (t.over_score >= 60 ? { color: '#86efac' } : {})}>
                        {fmtNum(t.over_score)}
                      </td>
                      <td className="trank-td trank-mono trank-bold" style={t.under_score >= 75 ? { color: '#38bdf8' } : (t.under_score >= 60 ? { color: '#7dd3fc' } : {})}>
                        {fmtNum(t.under_score)}
                      </td>
                      {showWF && (
                        <>
                          <td className="trank-td trank-mono trank-bold" style={t.wf_over_score >= 70 ? { color: '#2dd4bf' } : (t.wf_over_score >= 60 ? { color: '#99f6e4' } : {})}>
                            {fmtNum(t.wf_over_score)}
                          </td>
                          <td className="trank-td trank-mono trank-bold" style={t.wf_under_score >= 70 ? { color: '#a78bfa' } : (t.wf_under_score >= 60 ? { color: '#ddd6fe' } : {})}>
                            {fmtNum(t.wf_under_score)}
                          </td>
                        </>
                      )}
                    </>
                  )}
                  {showEff && (
                    <>
                      <td className="trank-td trank-mono trank-bold">{fmtNum(t.adj_o)}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.adj_d)}</td>
                      <td className={`trank-td trank-mono trank-bold ${netColor}`}>
                        {t.net_rtg != null ? `${t.net_rtg > 0 ? '+' : ''}${t.net_rtg.toFixed(1)}` : '—'}
                      </td>
                      <td className="trank-td trank-mono">{fmtNum(t.adj_t)}</td>
                      <td className="trank-td trank-mono">{t.sos != null ? `${t.sos > 0 ? '+' : ''}${t.sos.toFixed(1)}` : '—'}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.vol)}</td>
                    </>
                  )}
                  {showFF && (
                    <>
                      <td className="trank-td trank-mono">{fmtNum(t.ts_pct, 1, '%')}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.opp_ts_pct, 1, '%')}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.efg_pct, 1, '%')}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.tp_pct, 1, '%')}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.orb_pct, 1, '%')}</td>
                      <td className="trank-td trank-mono">{fmtNum(t.tov_pct, 1, '%')}</td>
                    </>
                  )}
                  {showBet && (
                    <>
                      <td className="trank-td trank-mono trank-bold" style={bufColor ? { color: bufColor } : {}}>
                        {fmtNum(t.buffer_floor_pct, 0, '%')}
                      </td>
                      <td className="trank-td trank-mono">
                        {t.team_bias != null ? `${t.team_bias > 0 ? '+' : ''}${Number(t.team_bias).toFixed(1)}` : '—'}
                      </td>
                      <td className="trank-td trank-mono" style={t.sdi_pct != null ? { color: sdiColor } : {}}>
                        {fmtNum(t.sdi_pct, 1, '%')}
                      </td>
                      <td className="trank-td trank-mono">{fmtNum(t.creator_pct, 1, '%')}</td>
                    </>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      )}
      {filteredTeams.length > 250 && (
        <div className="trank-footer-note">
          Showing top 250 of {filteredTeams.length} matching teams. Filter by league or search to narrow results.
        </div>
      )}
    </div>
  )
}
