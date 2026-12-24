import { useState, useEffect, useMemo } from 'react'
import { fetchDartsRankings, fetchDartsDaily } from '../api'
import { evaluateMatchup, parseOddsToDecimal, decimalToAmerican, calcEvAndKelly } from '../dartsEngine'

const DEFAULT_ASC_COLS = new Set(['rank_overall', 'avg_win_darts'])

const FORMAT_OPTIONS = [
  { key: 'legs:9', label: 'Best of 9 Legs (First to 5)', format: 'legs', bestOf: 9 },
  { key: 'legs:11', label: 'Best of 11 Legs (First to 6)', format: 'legs', bestOf: 11 },
  { key: 'legs:13', label: 'Best of 13 Legs (First to 7)', format: 'legs', bestOf: 13 },
  { key: 'legs:15', label: 'Best of 15 Legs (First to 8)', format: 'legs', bestOf: 15 },
  { key: 'legs:19', label: 'Best of 19 Legs (First to 10)', format: 'legs', bestOf: 19 },
  { key: 'sets:5', label: 'Best of 5 Sets (First to 3)', format: 'sets', bestOf: 5 },
  { key: 'sets:7', label: 'Best of 7 Sets (First to 4)', format: 'sets', bestOf: 7 },
  { key: 'sets:9', label: 'Best of 9 Sets (First to 5)', format: 'sets', bestOf: 9 },
  { key: 'sets:11', label: 'Best of 11 Sets (First to 6)', format: 'sets', bestOf: 11 },
  { key: 'sets:13', label: 'Best of 13 Sets (First to 7)', format: 'sets', bestOf: 13 },
]

function fmtNum(v, d = 1, suffix = '') {
  if (v == null || Number.isNaN(Number(v))) return '—'
  return `${Number(v).toFixed(d)}${suffix}`
}

function buildFallbackPlayer(name, rawProf) {
  return {
    name,
    rank_overall: null,
    matches_played: rawProf?.matches_played ?? 0,
    composite_skill: rawProf?.three_da ?? 91.5,
    elo: rawProf?.elo ?? 1500.0,
    three_da: rawProf?.three_da ?? 91.5,
    three_da_recent: rawProf?.three_da_recent ?? rawProf?.three_da ?? 91.5,
    fir9: rawProf?.fir9 ?? 99.0,
    fir9_recent: rawProf?.fir9_recent ?? rawProf?.fir9 ?? 99.0,
    fir9_3da_gap: rawProf?.fir9_3da_gap ?? 7.5,
    coe_pct: rawProf?.coe_pct ?? 36.5,
    coe_recent_pct: rawProf?.coe_recent_pct ?? rawProf?.coe_pct ?? 36.5,
    hold_pct: rawProf?.hold_pct ?? 62.0,
    hold_recent_pct: rawProf?.hold_recent_pct ?? rawProf?.hold_pct ?? 62.0,
    break_pct: rawProf?.break_pct ?? 38.0,
    break_recent_pct: rawProf?.break_recent_pct ?? rawProf?.break_pct ?? 38.0,
    r180_per_leg: rawProf?.r180_per_leg ?? 0.23,
    r180_per_leg_recent: rawProf?.r180_per_leg_recent ?? rawProf?.r180_per_leg ?? 0.23,
    r180_per_visit: rawProf?.r180_per_visit ?? 0.044,
    avg_win_darts: rawProf?.avg_win_darts ?? 15.8,
  }
}

export default function DartsDashboard() {
  const [rankingsPayload, setRankingsPayload] = useState(null)
  const [dailyPayload, setDailyPayload] = useState(null)
  const [loading, setLoading] = useState(true)
  const [subTab, setSubTab] = useState('boards') // 'boards' | 'calculator' | 'power'

  // Power rankings controls
  const [search, setSearch] = useState('')
  const [minMatches, setMinMatches] = useState(20)
  const [sortCol, setSortCol] = useState('composite_skill')
  const [sortDir, setSortDir] = useState('desc')

  // Interactive Matchup & EV Calculator controls
  const [homeQuery, setHomeQuery] = useState('')
  const [awayQuery, setAwayQuery] = useState('')
  const [formatKey, setFormatKey] = useState('legs:11')
  const [oddsHome, setOddsHome] = useState('')
  const [oddsAway, setOddsAway] = useState('')
  const [hcapLine, setHcapLine] = useState('-1.5')
  const [oddsHcapHome, setOddsHcapHome] = useState('')
  const [oddsHcapAway, setOddsHcapAway] = useState('')
  const [legsLine, setLegsLine] = useState('9.5')
  const [oddsLegsOver, setOddsLegsOver] = useState('')
  const [oddsLegsUnder, setOddsLegsUnder] = useState('')
  const [c180Line, setC180Line] = useState('4.5')
  const [odds180Over, setOdds180Over] = useState('')
  const [odds180Under, setOdds180Under] = useState('')
  const [oddsMost180Home, setOddsMost180Home] = useState('')
  const [oddsMost180Draw, setOddsMost180Draw] = useState('')
  const [oddsMost180Away, setOddsMost180Away] = useState('')
  const [highOutLine, setHighOutLine] = useState('120.5')
  const [oddsHighOutOver, setOddsHighOutOver] = useState('')
  const [oddsHighOutUnder, setOddsHighOutUnder] = useState('')
  const [co100Line, setCo100Line] = useState('1.5')
  const [oddsCo100Over, setOddsCo100Over] = useState('')
  const [oddsCo100Under, setOddsCo100Under] = useState('')

  // Board sub-controls
  const [boardSource, setBoardSource] = useState('upcoming') // 'upcoming' | 'recent'
  const [boardFilter, setBoardFilter] = useState('all') // 'all' | 'ml65' | 'm180_65' | 'ho_120'
  const [dateFilter, setDateFilter] = useState('all')

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([fetchDartsRankings(), fetchDartsDaily()])
      .then(([rData, dData]) => {
        if (!alive) return
        setRankingsPayload(rData)
        setDailyPayload(dData)
        const up = dData?.upcoming_matches || []
        const players = rData?.players || []
        if (up.length > 0) {
          setSubTab('boards')
          setBoardSource('upcoming')
          setHomeQuery(up[0].home)
          setAwayQuery(up[0].away)
          const fmt = up[0].format_type === 'sets' ? 'sets' : 'legs'
          const bo = up[0].best_of || (2 * (up[0].race_to || 6) - 1)
          if (FORMAT_OPTIONS.some(o => o.key === `${fmt}:${bo}`)) {
            setFormatKey(`${fmt}:${bo}`)
          }
        } else {
          setBoardSource('recent')
          setSubTab('calculator')
          if (players.length >= 2) {
            const lit = players.find(p => p.name.includes('Littler'))
            const hump = players.find(p => p.name.includes('Humphries'))
            setHomeQuery((lit || players[0]).name)
            setAwayQuery((hump || players[1]).name)
          }
        }
        setLoading(false)
      })
      .catch(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [])

  const players = rankingsPayload?.players || []
  const tourBaseline = rankingsPayload?.tour_baseline || {}
  const upcomingMatches = dailyPayload?.upcoming_matches || []
  const recentMatches = dailyPayload?.recent_matches || []
  const latestEvent = dailyPayload?.latest_event || {}

  // Include both D-Index players (>=10m) and any qualifier appearing on upcoming/recent boards
  const { playerMap, allSelectablePlayers } = useMemo(() => {
    const m = new Map()
    for (const p of players) m.set(p.name, p)
    for (const match of [...upcomingMatches, ...recentMatches]) {
      if (match.home && !m.has(match.home)) {
        m.set(match.home, buildFallbackPlayer(match.home, match.profiles?.home))
      }
      if (match.away && !m.has(match.away)) {
        m.set(match.away, buildFallbackPlayer(match.away, match.profiles?.away))
      }
    }
    const list = [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
    return { playerMap: m, allSelectablePlayers: list }
  }, [players, upcomingMatches, recentMatches])

  const homePlayer = playerMap.get(homeQuery) || players[0] || null
  const awayPlayer = playerMap.get(awayQuery) || players[1] || null

  const activeFormat = FORMAT_OPTIONS.find(o => o.key === formatKey) || FORMAT_OPTIONS[1]
  const raceTo = Math.max(1, Math.floor((activeFormat.bestOf + 1) / 2))
  const unitWord = activeFormat.format === 'sets' ? 'Sets' : 'Legs'

  const projection = useMemo(() => {
    if (!homePlayer || !awayPlayer) return null
    return evaluateMatchup(homePlayer, awayPlayer, raceTo, tourBaseline, activeFormat.format, 0.5)
  }, [homePlayer, awayPlayer, raceTo, tourBaseline, activeFormat.format])

  const legLinesAvailable = useMemo(
    () => Object.keys(projection?.total_legs_ou || {}),
    [projection]
  )
  const c180LinesAvailable = useMemo(
    () => Object.keys(projection?.total_180s_ou || {}),
    [projection]
  )
  const hcapLinesAvailable = useMemo(
    () => ['-3.5', '-2.5', '-1.5', '+1.5', '+2.5', '+3.5'].filter(l => `home_${l}` in (projection?.handicaps || {})),
    [projection]
  )

  const activeHcapLine = hcapLinesAvailable.includes(hcapLine)
    ? hcapLine
    : (hcapLinesAvailable.includes('-1.5') ? '-1.5' : (hcapLinesAvailable[0] || '-1.5'))

  const activeLegsLine = legLinesAvailable.includes(legsLine)
    ? legsLine
    : (legLinesAvailable[Math.floor(legLinesAvailable.length / 2)] || '5.5')

  const active180Line = c180LinesAvailable.includes(c180Line)
    ? c180Line
    : (c180LinesAvailable[Math.floor(c180LinesAvailable.length / 2)] || '4.5')

  const highOutLinesAvailable = useMemo(
    () => Object.keys(projection?.high_out_ou || {}),
    [projection]
  )
  const activeHighOutLine = highOutLinesAvailable.includes(highOutLine)
    ? highOutLine
    : '120.5'

  const co100LinesAvailable = useMemo(
    () => Object.keys(projection?.co_100_plus_ou || {}),
    [projection]
  )
  const activeCo100Line = co100LinesAvailable.includes(co100Line)
    ? co100Line
    : (co100LinesAvailable[Math.min(1, Math.max(0, co100LinesAvailable.length - 1))] || '1.5')

  const edges = useMemo(() => {
    if (!projection || !homePlayer || !awayPlayer) return []
    const out = []
    const addEdge = (label, prob, rawOdds) => {
      const dec = parseOddsToDecimal(rawOdds)
      if (!dec || prob == null) return
      const res = calcEvAndKelly(prob, dec)
      if (res) out.push({ label, ...res })
    }
    addEdge(`ML ${homePlayer.name}`, projection.p_home_win, oddsHome)
    addEdge(`ML ${awayPlayer.name}`, projection.p_away_win, oddsAway)

    const pHcap = projection.handicaps?.[`home_${activeHcapLine}`]
    if (pHcap != null) {
      addEdge(`${homePlayer.name} ${activeHcapLine} ${unitWord}`, pHcap, oddsHcapHome)
      const invLine = -Number(activeHcapLine)
      addEdge(`${awayPlayer.name} ${invLine >= 0 ? '+' : ''}${invLine.toFixed(1)} ${unitWord}`, 1 - pHcap, oddsHcapAway)
    }

    const ouLeg = projection.total_legs_ou?.[activeLegsLine]
    if (ouLeg) {
      addEdge(`Total ${unitWord} Over ${activeLegsLine}`, ouLeg.over, oddsLegsOver)
      addEdge(`Total ${unitWord} Under ${activeLegsLine}`, ouLeg.under, oddsLegsUnder)
    }

    const ou180 = projection.total_180s_ou?.[active180Line]
    if (ou180) {
      addEdge(`Total 180s Over ${active180Line}`, ou180.over, odds180Over)
      addEdge(`Total 180s Under ${active180Line}`, ou180.under, odds180Under)
    }

    const m180 = projection.most_180s
    if (m180) {
      const hasDraw = parseOddsToDecimal(oddsMost180Draw) != null
      addEdge(`Most 180s ${homePlayer.name}${hasDraw ? '' : ' (DNB)'}`, hasDraw ? m180.home : m180.home_dnb, oddsMost180Home)
      if (hasDraw) addEdge('Most 180s Tie', m180.draw, oddsMost180Draw)
      addEdge(`Most 180s ${awayPlayer.name}${hasDraw ? '' : ' (DNB)'}`, hasDraw ? m180.away : m180.away_dnb, oddsMost180Away)
    }

    const ouHo = projection.high_out_ou?.[activeHighOutLine]
    if (ouHo) {
      addEdge(`Highest Checkout Over ${activeHighOutLine}`, ouHo.over, oddsHighOutOver)
      addEdge(`Highest Checkout Under ${activeHighOutLine}`, ouHo.under, oddsHighOutUnder)
    }

    const ouCo100 = projection.co_100_plus_ou?.[activeCo100Line]
    if (ouCo100) {
      addEdge(`Total 100+ CO Over ${activeCo100Line}`, ouCo100.over, oddsCo100Over)
      addEdge(`Total 100+ CO Under ${activeCo100Line}`, ouCo100.under, oddsCo100Under)
    }
    return out.sort((a, b) => b.evPct - a.evPct)
  }, [
    projection, homePlayer, awayPlayer, unitWord,
    oddsHome, oddsAway, activeHcapLine, oddsHcapHome, oddsHcapAway,
    activeLegsLine, oddsLegsOver, oddsLegsUnder,
    active180Line, odds180Over, odds180Under,
    oddsMost180Home, oddsMost180Draw, oddsMost180Away,
    activeHighOutLine, oddsHighOutOver, oddsHighOutUnder,
    activeCo100Line, oddsCo100Over, oddsCo100Under,
  ])

  const upcomingDates = useMemo(
    () => [...new Set(upcomingMatches.map(m => m.match_date).filter(Boolean))],
    [upcomingMatches]
  )

  const filteredRankings = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = players.filter(p => {
      if ((p.matches_played || 0) < minMatches) return false
      if (q && !p.name.toLowerCase().includes(q)) return false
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
  }, [players, minMatches, search, sortCol, sortDir])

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

  const loadMatchIntoCalculator = (m) => {
    setHomeQuery(m.home)
    setAwayQuery(m.away)
    const fmt = m.format_type === 'sets' ? 'sets' : 'legs'
    const bo = m.best_of || (2 * (m.race_to || 6) - 1)
    if (FORMAT_OPTIONS.some(o => o.key === `${fmt}:${bo}`)) {
      setFormatKey(`${fmt}:${bo}`)
    }
    setOddsHome('')
    setOddsAway('')
    setOddsHcapHome('')
    setOddsHcapAway('')
    setOddsLegsOver('')
    setOddsLegsUnder('')
    setOdds180Over('')
    setOdds180Under('')
    setOddsMost180Home('')
    setOddsMost180Draw('')
    setOddsMost180Away('')
    setOddsHighOutOver('')
    setOddsHighOutUnder('')
    setOddsCo100Over('')
    setOddsCo100Under('')
    setSubTab('calculator')
  }

  if (loading) {
    return <div className="loading">🎯 Loading Darts Power Index & Fixtures…</div>
  }

  if (!rankingsPayload || players.length === 0) {
    return (
      <div className="empty-state">
        <div className="icon">🎯</div>
        <p>Darts Power Index not synced yet. Run <code>python darts/run_darts_daily.py</code> to generate data.</p>
      </div>
    )
  }

  const effectiveSource = (boardSource === 'upcoming' && upcomingMatches.length > 0) ? 'upcoming' : 'recent'
  const rawBoardList = effectiveSource === 'upcoming' ? upcomingMatches : recentMatches
  const boardMatchesToShow = rawBoardList.filter(m => {
    if (effectiveSource === 'upcoming' && dateFilter !== 'all' && m.match_date !== dateFilter) return false
    if (boardFilter === 'ml65') return m.alignment === 'STRONG' || Math.max(m.p_home_win, m.p_away_win) >= 0.65
    if (boardFilter === 'm180_65') {
      const m180 = m.most_180s
      return m180 && Math.max(m180.home_dnb || 0, m180.away_dnb || 0) >= 0.65
    }
    if (boardFilter === 'ho_120') {
      return (m.high_out_ou?.['120.5']?.over || 0) >= 0.65
    }
    return true
  })

  return (
    <div className="trank-wrapper">
      {/* Header Banner */}
      <div className="trank-header-card">
        <div className="trank-title-block">
          <h2>🎯 Blowrout D-Index — PDC Quantitative Darts Engine</h2>
          <p>
            {rankingsPayload.total_matches_ingested?.toLocaleString()} Pro Tour matches indexed through {rankingsPayload.latest_match_date} ·{' '}
            {players.length} ranked Tour players · Top-Down DP + 501 Monte Carlo
          </p>
        </div>

        <div className="trank-tabs">
          <button
            className={`trank-tab ${subTab === 'boards' ? 'active' : ''}`}
            onClick={() => setSubTab('boards')}
          >
            📺 {upcomingMatches.length > 0 ? `Upcoming TV Fixtures (${upcomingMatches.length})` : `Latest Event (${recentMatches.length})`}
          </button>
          <button
            className={`trank-tab ${subTab === 'calculator' ? 'active' : ''}`}
            onClick={() => setSubTab('calculator')}
          >
            🎯 Matchup & EV Calculator
          </button>
          <button
            className={`trank-tab ${subTab === 'power' ? 'active' : ''}`}
            onClick={() => setSubTab('power')}
          >
            📊 D-Index Power Rankings
          </button>
        </div>
      </div>

      {/* TAB 1: UPCOMING TV FIXTURES & LATEST GRADED EVENT */}
      {subTab === 'boards' && (
        <>
          <div className="trank-header-card">
            <div className="trank-title-block">
              <h2>
                {effectiveSource === 'upcoming'
                  ? `Upcoming Televised PDC Schedule (${boardMatchesToShow.length} Fixtures)`
                  : `Latest Graded PDC Event: ${latestEvent.event_name || 'N/A'} (${latestEvent.match_date || ''})`}
              </h2>
              {effectiveSource === 'upcoming' ? (
                <p>
                  Model Consensus across Sets & Legs format · Click <b>Scan EV</b> on any match to enter sportsbook odds
                </p>
              ) : (
                latestEvent.evaluated_min5 > 0 && (
                  <p>
                    Strict Zero-Lookahead Verification: <b>{latestEvent.correct_min5}/{latestEvent.evaluated_min5}</b> ({latestEvent.accuracy_min5_pct}%) Winners
                    {latestEvent.strong_n > 0 && ` · STRONG Tier: ${latestEvent.strong_correct}/${latestEvent.strong_n} (${latestEvent.strong_accuracy_pct}%)`}
                  </p>
                )
              )}
            </div>

            <div className="trank-filters">
              {upcomingMatches.length > 0 && (
                <>
                  <button
                    className={`trank-tab ${effectiveSource === 'upcoming' ? 'active' : ''}`}
                    onClick={() => setBoardSource('upcoming')}
                  >
                    Upcoming TV ({upcomingMatches.length})
                  </button>
                  <button
                    className={`trank-tab ${effectiveSource === 'recent' ? 'active' : ''}`}
                    onClick={() => setBoardSource('recent')}
                  >
                    Latest Graded ({recentMatches.length})
                  </button>
                </>
              )}
              {effectiveSource === 'upcoming' && upcomingDates.length > 1 && (
                <select className="control-select" value={dateFilter} onChange={e => setDateFilter(e.target.value)}>
                  <option value="all">All Dates ({upcomingMatches.length})</option>
                  {upcomingDates.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              )}
              <button className={`trank-tab ${boardFilter === 'all' ? 'active' : ''}`} onClick={() => setBoardFilter('all')}>
                All ({rawBoardList.length})
              </button>
              <button className={`trank-tab ${boardFilter === 'ml65' ? 'active' : ''}`} onClick={() => setBoardFilter('ml65')}>
                🎯 ML ≥65%
              </button>
              <button className={`trank-tab ${boardFilter === 'm180_65' ? 'active' : ''}`} onClick={() => setBoardFilter('m180_65')}>
                🔥 Most 180s ≥65%
              </button>
              <button className={`trank-tab ${boardFilter === 'ho_120' ? 'active' : ''}`} onClick={() => setBoardFilter('ho_120')}>
                💥 High Out &gt;120.5 ≥65%
              </button>
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <th className="trank-th">When / Event</th>
                  <th className="trank-th">Matchup (Player A vs Player B)</th>
                  <th className="trank-th" title="Match Winner (Moneyline) Consensus Probability">ML Prob</th>
                  <th className="trank-th" title="Model Fair Decimal Odds">Fair Odds</th>
                  <th className="trank-th" title="Expected Sets/Legs">Projection</th>
                  <th className="trank-th" title="Expected Match Total 180s (Home / Away Split)">Exp 180s</th>
                  <th className="trank-th" title="Most 180s Head-to-Head (Draw No Bet Favorite %)">Most 180s</th>
                  <th className="trank-th" title="Expected Highest Checkout + Over 120.5 Probability">High Out</th>
                  <th className="trank-th" title="Expected Match Total 100+ Checkouts & Over 1.5 Probability">100+ CO</th>
                  <th className="trank-th" title="Moneyline Model Consensus Alignment Tier">ML Tier</th>
                  <th className="trank-th">Action / Result</th>
                </tr>
              </thead>
              <tbody>
                {boardMatchesToShow.map((m, i) => {
                  const act = m.actual
                  const isSets = m.format_type === 'sets'
                  const expU = m.expected_units ?? m.expected_legs
                  const hMp = m.profiles?.home?.matches_played ?? 0
                  const aMp = m.profiles?.away?.matches_played ?? 0
                  const m180 = m.most_180s || {}
                  const fav180Side = (m180.home_dnb ?? 0.5) >= (m180.away_dnb ?? 0.5) ? 'home' : 'away'
                  const fav180Name = (fav180Side === 'home' ? m.home : m.away).split(',')[0]
                  const fav180Prob = fav180Side === 'home' ? (m180.home_dnb ?? 0.5) : (m180.away_dnb ?? 0.5)
                  const p120 = m.high_out_ou?.['120.5']?.over
                  const p100 = m.high_out_ou?.['100.5']?.over
                  return (
                    <tr key={`${m.home}-${m.away}-${m.match_date}-${i}`} className="trank-row">
                      <td className="trank-td trank-mono" style={{ textAlign: 'left' }}>
                        <div className="trank-bold" style={{ color: 'var(--text-header)' }}>
                          {m.match_date}{m.match_time_utc ? ` · ${m.match_time_utc.replace(' UTC', 'z')}` : ''}
                        </div>
                        <div className="trank-league-sub">
                          <span>{m.event_name}</span>
                          <span className="trank-tier-pill trank-tier-b">{m.round_code || `BO${m.best_of || 2 * m.race_to - 1}`}</span>
                        </div>
                      </td>
                      <td className="trank-td trank-team-cell">
                        <div className="trank-team-name">
                          <span style={m.pick === m.home ? { color: '#38bdf8' } : {}}>
                            {m.home_seed ? `(${m.home_seed}) ` : ''}{m.home}
                          </span>
                          {hMp === 0 && <span className="trank-tier-pill" style={{ marginLeft: 4, background: 'rgba(234,179,8,0.16)', color: '#eab308' }}>0m</span>}
                          {' vs '}
                          <span style={m.pick === m.away ? { color: '#38bdf8' } : {}}>
                            {m.away_seed ? `(${m.away_seed}) ` : ''}{m.away}
                          </span>
                          {aMp === 0 && <span className="trank-tier-pill" style={{ marginLeft: 4, background: 'rgba(234,179,8,0.16)', color: '#eab308' }}>0m</span>}
                        </div>
                        <div className="trank-league-sub">
                          3DA: {m.profiles?.home?.three_da?.toFixed(1)} vs {m.profiles?.away?.three_da?.toFixed(1)} ·
                          Fir9: {m.profiles?.home?.fir9?.toFixed(1)} vs {m.profiles?.away?.fir9?.toFixed(1)} ·
                          COE: {m.profiles?.home?.coe_pct?.toFixed(0)}% vs {m.profiles?.away?.coe_pct?.toFixed(0)}%
                        </div>
                      </td>
                      <td className="trank-td trank-mono trank-bold">
                        <span style={m.pick === m.home ? { color: '#38bdf8' } : {}}>{(m.p_home_win * 100).toFixed(1)}%</span>
                        {' / '}
                        <span style={m.pick === m.away ? { color: '#38bdf8' } : {}}>{(m.p_away_win * 100).toFixed(1)}%</span>
                      </td>
                      <td className="trank-td trank-mono">
                        {m.fair_odds_home.toFixed(2)} / {m.fair_odds_away.toFixed(2)}
                      </td>
                      <td className="trank-td trank-mono">
                        {isSets ? (
                          <>
                            <b>{expU.toFixed(2)}</b> Sets <span className="trank-subpct">({m.expected_legs.toFixed(1)}L)</span>
                          </>
                        ) : (
                          <>
                            <b>{m.expected_legs.toFixed(2)}</b> Legs
                          </>
                        )}
                      </td>
                      <td className="trank-td trank-mono">
                        <div className="trank-bold">{m.expected_180s.toFixed(2)}</div>
                        {m.expected_180s_home != null && (
                          <div className="trank-subpct">{m.expected_180s_home.toFixed(1)} / {m.expected_180s_away.toFixed(1)}</div>
                        )}
                      </td>
                      <td className="trank-td trank-mono">
                        {m180.home_dnb != null ? (
                          <>
                            <span className="trank-bold" style={fav180Prob >= 0.65 ? { color: '#22c55e' } : {}}>
                              {fav180Name} {(fav180Prob * 100).toFixed(0)}%
                            </span>
                            <div className="trank-subpct">DNB · Draw {(m180.draw * 100).toFixed(0)}%</div>
                          </>
                        ) : '—'}
                      </td>
                      <td className="trank-td trank-mono">
                        {m.expected_high_out != null ? (
                          <>
                            <div className="trank-bold">{m.expected_high_out.toFixed(0)}</div>
                            <div className="trank-subpct">
                              {p120 != null ? `O120.5: ${(p120 * 100).toFixed(0)}%` : (p100 != null ? `O100.5: ${(p100 * 100).toFixed(0)}%` : '')}
                            </div>
                          </>
                        ) : '—'}
                      </td>
                      <td className="trank-td trank-mono">
                        {m.expected_co_100_plus != null ? (
                          <>
                            <div className="trank-bold">{m.expected_co_100_plus.toFixed(2)}</div>
                            {m.co_100_plus_ou?.['1.5'] && (
                              <div className="trank-subpct">O1.5: {(m.co_100_plus_ou['1.5'].over * 100).toFixed(0)}%</div>
                            )}
                          </>
                        ) : '—'}
                      </td>
                      <td className="trank-td">
                        <span className={`trank-tier-pill ${m.alignment === 'STRONG' ? 'trank-tier-s' : (m.alignment === 'LEAN' ? 'trank-tier-b' : '')}`}>
                          {m.alignment}
                        </span>
                      </td>
                      <td className="trank-td trank-mono">
                        {act ? (
                          <span className={act.correct ? 'trank-pos-hi trank-bold' : 'trank-neg'}>
                            {act.home_legs}-{act.away_legs} ({act.total_180s}x180{act.high_out ? ` · ${act.high_out} CO` : ''}) {act.correct ? '✓' : '✗'}
                          </span>
                        ) : (
                          <button className="control-btn" onClick={() => loadMatchIntoCalculator(m)}>
                            Scan EV
                          </button>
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

      {/* TAB 2: INTERACTIVE MATCHUP & SPORTSBOOK EV CALCULATOR */}
      {subTab === 'calculator' && projection && homePlayer && awayPlayer && (
        <div className="darts-calc-grid">
          <div className="darts-card">
            <div className="darts-card-title">Matchup Setup & Pre-Match Profile</div>
            <div className="darts-selectors">
              <div className="darts-field">
                <label>Player A (Home)</label>
                <select className="control-select" value={homePlayer.name} onChange={e => setHomeQuery(e.target.value)}>
                  {allSelectablePlayers.map(p => (
                    <option key={p.name} value={p.name}>
                      {p.rank_overall ? `#${p.rank_overall}` : '[Q]'} {p.name} ({p.three_da.toFixed(1)} · {p.matches_played}m)
                    </option>
                  ))}
                </select>
              </div>
              <button
                className="control-btn"
                title="Swap Players"
                style={{ alignSelf: 'flex-end', height: 34 }}
                onClick={() => {
                  const h = homePlayer.name
                  const a = awayPlayer.name
                  setHomeQuery(a)
                  setAwayQuery(h)
                }}
              >
                ⇄
              </button>
              <div className="darts-field">
                <label>Player B (Away)</label>
                <select className="control-select" value={awayPlayer.name} onChange={e => setAwayQuery(e.target.value)}>
                  {allSelectablePlayers.map(p => (
                    <option key={p.name} value={p.name}>
                      {p.rank_overall ? `#${p.rank_overall}` : '[Q]'} {p.name} ({p.three_da.toFixed(1)} · {p.matches_played}m)
                    </option>
                  ))}
                </select>
              </div>
              <div className="darts-field">
                <label>Format</label>
                <select className="control-select" value={formatKey} onChange={e => setFormatKey(e.target.value)}>
                  {FORMAT_OPTIONS.map(o => (
                    <option key={o.key} value={o.key}>{o.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {(homePlayer.matches_played === 0 || awayPlayer.matches_played === 0) && (
              <div className="trank-subpct" style={{ color: '#eab308' }}>
                Note: Players tagged [Q] (0m) have no 2025–2026 PDC ProTour matches cached and use Tour-baseline priors.
              </div>
            )}

            <table className="trank-table" style={{ marginTop: 6 }}>
              <thead>
                <tr>
                  <th className="trank-th">Metric</th>
                  <th className="trank-th">{homePlayer.name}</th>
                  <th className="trank-th">{awayPlayer.name}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Composite Skill / Rank', `${homePlayer.composite_skill.toFixed(2)} (${homePlayer.rank_overall ? `#${homePlayer.rank_overall}` : 'Unranked'})`, `${awayPlayer.composite_skill.toFixed(2)} (${awayPlayer.rank_overall ? `#${awayPlayer.rank_overall}` : 'Unranked'})`],
                  ['Elo Rating (Matches)', `${homePlayer.elo.toFixed(0)} (${homePlayer.matches_played})`, `${awayPlayer.elo.toFixed(0)} (${awayPlayer.matches_played})`],
                  ['3DA (Season / L12)', `${homePlayer.three_da.toFixed(2)} / ${homePlayer.three_da_recent.toFixed(2)}`, `${awayPlayer.three_da.toFixed(2)} / ${awayPlayer.three_da_recent.toFixed(2)}`],
                  ['First-9 Avg (SIERA)', homePlayer.fir9.toFixed(2), awayPlayer.fir9.toFixed(2)],
                  ['Checkout (COE%)', `${homePlayer.coe_pct.toFixed(1)}%`, `${awayPlayer.coe_pct.toFixed(1)}%`],
                  ['Base Hold / Break %', `${homePlayer.hold_pct.toFixed(1)}% / ${homePlayer.break_pct.toFixed(1)}%`, `${awayPlayer.hold_pct.toFixed(1)}% / ${awayPlayer.break_pct.toFixed(1)}%`],
                  ['Matchup Expected Hold%', `${(projection.p_home_hold * 100).toFixed(1)}%`, `${(projection.p_away_hold * 100).toFixed(1)}%`],
                  ['180s / Leg (Szn / L12)', `${homePlayer.r180_per_leg.toFixed(3)} / ${(homePlayer.r180_per_leg_recent ?? homePlayer.r180_per_leg).toFixed(3)}`, `${awayPlayer.r180_per_leg.toFixed(3)} / ${(awayPlayer.r180_per_leg_recent ?? awayPlayer.r180_per_leg).toFixed(3)}`],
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
                <div className="darts-kpi-lbl">{homePlayer.name} Fair ML</div>
                <div className="darts-kpi-val">{(projection.p_home_win * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds_home.toFixed(2)} ({decimalToAmerican(projection.fair_odds_home)})</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">{awayPlayer.name} Fair ML</div>
                <div className="darts-kpi-val">{(projection.p_away_win * 100).toFixed(1)}%</div>
                <div className="darts-kpi-sub">{projection.fair_odds_away.toFixed(2)} ({decimalToAmerican(projection.fair_odds_away)})</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected {unitWord}</div>
                <div className="darts-kpi-val">{projection.expected_units.toFixed(2)}</div>
                <div className="darts-kpi-sub">
                  {activeFormat.format === 'sets' ? `${projection.expected_legs.toFixed(1)}L · ` : ''}
                  O {activeLegsLine}: {(projection.total_legs_ou[activeLegsLine]?.over * 100).toFixed(1)}%
                </div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected 180s</div>
                <div className="darts-kpi-val">{projection.expected_180s.toFixed(2)}</div>
                <div className="darts-kpi-sub">
                  {projection.expected_180s_home.toFixed(1)} / {projection.expected_180s_away.toFixed(1)} · O {active180Line}: {(projection.total_180s_ou[active180Line]?.over * 100).toFixed(1)}%
                </div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected High Out</div>
                <div className="darts-kpi-val">{projection.expected_high_out.toFixed(1)}</div>
                <div className="darts-kpi-sub">
                  O {activeHighOutLine}: {(projection.high_out_ou[activeHighOutLine]?.over * 100).toFixed(1)}%
                </div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Exp 100+ Checkouts</div>
                <div className="darts-kpi-val">{projection.expected_co_100_plus.toFixed(2)}</div>
                <div className="darts-kpi-sub">
                  O {activeCo100Line}: {(projection.co_100_plus_ou[activeCo100Line]?.over * 100).toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="darts-scores-strip">
              <span className="darts-scores-lbl">Most 180s:</span>
              <span className="darts-score-pill">
                {homePlayer.name.split(',')[0]} <b>{(projection.most_180s.home * 100).toFixed(1)}%</b> (DNB {(projection.most_180s.home_dnb * 100).toFixed(1)}%)
              </span>
              <span className="darts-score-pill">
                Draw <b>{(projection.most_180s.draw * 100).toFixed(1)}%</b>
              </span>
              <span className="darts-score-pill">
                {awayPlayer.name.split(',')[0]} <b>{(projection.most_180s.away * 100).toFixed(1)}%</b> (DNB {(projection.most_180s.away_dnb * 100).toFixed(1)}%)
              </span>
            </div>

            <div className="darts-scores-strip">
              <span className="darts-scores-lbl">Player 100+ Finish:</span>
              <span className="darts-score-pill">
                {homePlayer.name.split(',')[0]} <b>{(projection.home_high_out_ou['99.5'].over * 100).toFixed(1)}%</b>
              </span>
              <span className="darts-score-pill">
                {awayPlayer.name.split(',')[0]} <b>{(projection.away_high_out_ou['99.5'].over * 100).toFixed(1)}%</b>
              </span>
            </div>

            <div className="darts-scores-strip">
              <span className="darts-scores-lbl">Top Scorelines:</span>
              {projection.top_scores.map(s => (
                <span key={s.score} className="darts-score-pill">
                  {s.score} <b>{(s.prob * 100).toFixed(1)}%</b>
                </span>
              ))}
            </div>
          </div>

          <div className="darts-card">
            <div className="darts-card-title">Sportsbook Fair-Odds & EV Edge Scanner</div>
            <p className="darts-help">
              Enter decimal (e.g. <code>1.85</code>) or American (e.g. <code>-115</code>, <code>+150</code>) odds from your book to detect +EV value.
            </p>

            <div className="darts-odds-grid">
              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Moneyline</div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`${homePlayer.name.split(',')[0]} Odds`} value={oddsHome} onChange={e => setOddsHome(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayPlayer.name.split(',')[0]} Odds`} value={oddsAway} onChange={e => setOddsAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  {activeFormat.format === 'sets' ? 'Set' : 'Leg'} Handicap (Home)
                  <select className="darts-mini-select" value={activeHcapLine} onChange={e => setHcapLine(e.target.value)}>
                    {hcapLinesAvailable.map(l => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home ${activeHcapLine} Odds`} value={oddsHcapHome} onChange={e => setOddsHcapHome(e.target.value)} />
                  <input className="darts-input" placeholder="Away Opposite Odds" value={oddsHcapAway} onChange={e => setOddsHcapAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total {unitWord} O/U
                  <select className="darts-mini-select" value={activeLegsLine} onChange={e => setLegsLine(e.target.value)}>
                    {legLinesAvailable.map(l => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${activeLegsLine} Odds`} value={oddsLegsOver} onChange={e => setOddsLegsOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${activeLegsLine} Odds`} value={oddsLegsUnder} onChange={e => setOddsLegsUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total 180s O/U
                  <select className="darts-mini-select" value={active180Line} onChange={e => setC180Line(e.target.value)}>
                    {c180LinesAvailable.map(l => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${active180Line} Odds`} value={odds180Over} onChange={e => setOdds180Over(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${active180Line} Odds`} value={odds180Under} onChange={e => setOdds180Under(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">Most 180s H2H (leave Draw empty for DNB)</div>
                <div className="darts-odds-row" style={{ gridTemplateColumns: '1fr 0.8fr 1fr' }}>
                  <input className="darts-input" placeholder={`${homePlayer.name.split(',')[0]} Odds`} value={oddsMost180Home} onChange={e => setOddsMost180Home(e.target.value)} />
                  <input className="darts-input" placeholder="Draw (opt)" value={oddsMost180Draw} onChange={e => setOddsMost180Draw(e.target.value)} />
                  <input className="darts-input" placeholder={`${awayPlayer.name.split(',')[0]} Odds`} value={oddsMost180Away} onChange={e => setOddsMost180Away(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Highest Match Checkout O/U
                  <select className="darts-mini-select" value={activeHighOutLine} onChange={e => setHighOutLine(e.target.value)}>
                    {highOutLinesAvailable.map(l => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${activeHighOutLine} Odds`} value={oddsHighOutOver} onChange={e => setOddsHighOutOver(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${activeHighOutLine} Odds`} value={oddsHighOutUnder} onChange={e => setOddsHighOutUnder(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total 100+ Checkouts O/U
                  <select className="darts-mini-select" value={activeCo100Line} onChange={e => setCo100Line(e.target.value)}>
                    {co100LinesAvailable.map(l => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Over ${activeCo100Line} Odds`} value={oddsCo100Over} onChange={e => setOddsCo100Over(e.target.value)} />
                  <input className="darts-input" placeholder={`Under ${activeCo100Line} Odds`} value={oddsCo100Under} onChange={e => setOddsCo100Under(e.target.value)} />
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
                      <span className={`trank-mono trank-bold ${e.evPct >= 2 ? 'trank-pos-hi' : (e.evPct < 0 ? 'trank-neg' : '')}`}>
                        EV {e.evPct >= 0 ? '+' : ''}{e.evPct.toFixed(2)}% {e.qKellyPct > 0 ? `· ${e.qKellyPct.toFixed(1)}% K` : ''}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="darts-edges-empty">
                Quick Fair Reference — {unitWord}, 180s &amp; Highest Checkouts:
                <div className="darts-quick-grid">
                  {legLinesAvailable.map(l => {
                    const v = projection.total_legs_ou[l]
                    return (
                      <div key={`unit-${l}`} className="darts-quick-row">
                        <span>{unitWord} {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {c180LinesAvailable.slice(1, 5).map(l => {
                    const v = projection.total_180s_ou[l]
                    if (!v) return null
                    return (
                      <div key={`180-${l}`} className="darts-quick-row">
                        <span>180s {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {['100.5', '120.5', '140.5', '169.5'].map(l => {
                    const v = projection.high_out_ou?.[l]
                    if (!v) return null
                    return (
                      <div key={`ho-${l}`} className="darts-quick-row">
                        <span>HiOut {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {['0.5', '1.5', '2.5', '3.5'].map(l => {
                    const v = projection.co_100_plus_ou?.[l]
                    if (!v) return null
                    return (
                      <div key={`co100-${l}`} className="darts-quick-row">
                        <span>100+ CO {l}</span>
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

      {/* TAB 3: D-INDEX POWER RANKINGS */}
      {subTab === 'power' && (
        <>
          <div className="trank-filters">
            <input
              type="text"
              className="trank-search"
              placeholder="Search player (e.g. Dobey, Humphries, Littler)..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <select className="control-select" value={minMatches} onChange={e => setMinMatches(Number(e.target.value))}>
              <option value={10}>Min 10 Matches</option>
              <option value={20}>Min 20 Matches</option>
              <option value={50}>Min 50 Matches</option>
              <option value={100}>Min 100 Matches</option>
            </select>
            <div className="trank-subpct" style={{ marginLeft: 'auto' }}>
              Load any player directly into the Matchup Calculator
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <Th col="rank_overall" label="#" title="Global D-Index Skill Rank" />
                  <Th col="name" label="PLAYER" title="Player Name" />
                  <Th col="matches_played" label="MP" title="Matches Played" />
                  <Th col="composite_skill" label="SKILL" title="Composite 3DA Skill Rating (Season 3DA + L12 + Fir9 SIERA + Elo)" />
                  <Th col="elo" label="ELO" title="Zero-Lookahead Match Elo" />
                  <Th col="three_da" label="3DA" title="Time-Decayed 3-Dart Average" />
                  <Th col="form_delta" label="L12 Δ" title="Recent 12 Matches 3DA minus Season 3DA" />
                  <Th col="fir9" label="FIR9" title="First-9 Darts Avg (Pure Scoring Power)" />
                  <Th col="coe_pct" label="COE%" title="Checkout Efficiency (COD / COO)" />
                  <Th col="hold_pct" label="HOLD%" title="Leg Win % When Throwing First" />
                  <Th col="break_pct" label="BRK%" title="Leg Win % Against Throw" />
                  <Th col="r180_per_leg" label="180/L" title="180s per Leg Played" />
                  <Th col="avg_win_darts" label="WIN DT" title="Average Darts per Won Leg" />
                </tr>
              </thead>
              <tbody>
                {filteredRankings.map(p => (
                  <tr key={p.name} className="trank-row">
                    <td className="trank-td trank-rk">{p.rank_overall}</td>
                    <td className="trank-td trank-team-cell">
                      <div className="trank-team-name">{p.name}</div>
                      <div className="trank-league-sub">
                        <button
                          className="trank-tier-pill trank-tier-b"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => { setHomeQuery(p.name); setSubTab('calculator') }}
                        >
                          Set Home
                        </button>
                        <button
                          className="trank-tier-pill trank-tier-a"
                          style={{ border: 'none', cursor: 'pointer' }}
                          onClick={() => { setAwayQuery(p.name); setSubTab('calculator') }}
                        >
                          Set Away
                        </button>
                      </div>
                    </td>
                    <td className="trank-td trank-mono">{p.matches_played}</td>
                    <td className="trank-td trank-mono trank-bold" style={{ color: '#38bdf8' }}>{fmtNum(p.composite_skill, 2)}</td>
                    <td className="trank-td trank-mono trank-bold">{fmtNum(p.elo, 1)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.three_da, 2)}</td>
                    <td className={`trank-td trank-mono ${p.form_delta >= 0.8 ? 'trank-pos-hi' : (p.form_delta <= -0.8 ? 'trank-neg' : '')}`}>
                      {p.form_delta >= 0 ? '+' : ''}{fmtNum(p.form_delta, 2)}
                    </td>
                    <td className="trank-td trank-mono trank-bold">{fmtNum(p.fir9, 2)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.coe_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.hold_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.break_pct, 1, '%')}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.r180_per_leg, 3)}</td>
                    <td className="trank-td trank-mono">{fmtNum(p.avg_win_darts, 1)}</td>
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
