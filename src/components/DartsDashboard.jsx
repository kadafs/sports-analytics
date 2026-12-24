import { useState, useEffect, useMemo } from 'react'
import { fetchDartsRankings, fetchDartsDaily } from '../api'
import { evaluateMatchup, parseOddsToDecimal, decimalToAmerican, calcEvAndKelly } from '../dartsEngine'

const DEFAULT_ASC_COLS = new Set(['rank_overall', 'avg_win_darts'])

function fmtNum(v, d = 1, suffix = '') {
  if (v == null || Number.isNaN(Number(v))) return '—'
  return `${Number(v).toFixed(d)}${suffix}`
}

export default function DartsDashboard() {
  const [rankingsPayload, setRankingsPayload] = useState(null)
  const [dailyPayload, setDailyPayload] = useState(null)
  const [loading, setLoading] = useState(true)
  const [subTab, setSubTab] = useState('calculator') // 'calculator' | 'boards' | 'power'

  // Power rankings controls
  const [search, setSearch] = useState('')
  const [minMatches, setMinMatches] = useState(20)
  const [sortCol, setSortCol] = useState('composite_skill')
  const [sortDir, setSortDir] = useState('desc')

  // Interactive Matchup & EV Calculator controls
  const [homeQuery, setHomeQuery] = useState('')
  const [awayQuery, setAwayQuery] = useState('')
  const [bestOf, setBestOf] = useState(11)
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

  // Daily board filter
  const [boardFilter, setBoardFilter] = useState('all') // 'all' | 'strong'

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([fetchDartsRankings(), fetchDartsDaily()])
      .then(([rData, dData]) => {
        if (!alive) return
        setRankingsPayload(rData)
        setDailyPayload(dData)
        const players = rData?.players || []
        if (players.length >= 2) {
          const lit = players.find(p => p.name.includes('Littler'))
          const hump = players.find(p => p.name.includes('Humphries'))
          setHomeQuery((lit || players[0]).name)
          setAwayQuery((hump || players[1]).name)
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

  const playerMap = useMemo(() => {
    const m = new Map()
    for (const p of players) m.set(p.name, p)
    return m
  }, [players])

  const sortedPlayersAlpha = useMemo(
    () => [...players].sort((a, b) => a.name.localeCompare(b.name)),
    [players]
  )

  const homePlayer = playerMap.get(homeQuery) || players[0] || null
  const awayPlayer = playerMap.get(awayQuery) || players[1] || null
  const raceTo = Math.max(1, Math.floor((Number(bestOf) + 1) / 2))

  const projection = useMemo(() => {
    if (!homePlayer || !awayPlayer) return null
    return evaluateMatchup(homePlayer, awayPlayer, raceTo, tourBaseline, 0.5)
  }, [homePlayer, awayPlayer, raceTo, tourBaseline])

  // Auto-align default O/U line selections to closest balanced line when format changes
  const legLinesAvailable = useMemo(
    () => Object.keys(projection?.total_legs_ou || {}),
    [projection]
  )
  const c180LinesAvailable = useMemo(
    () => Object.keys(projection?.total_180s_ou || {}),
    [projection]
  )

  const activeLegsLine = legLinesAvailable.includes(legsLine)
    ? legsLine
    : (legLinesAvailable[Math.floor(legLinesAvailable.length / 2)] || '9.5')

  const active180Line = c180LinesAvailable.includes(c180Line)
    ? c180Line
    : '4.5'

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

    const hKey = `home_${Number(hcapLine) >= 0 ? '+' : ''}${Number(hcapLine).toFixed(1)}`
    const pHcap = projection.handicaps?.[hKey]
    if (pHcap != null) {
      addEdge(`${homePlayer.name} ${hcapLine} Legs`, pHcap, oddsHcapHome)
      const invLine = -Number(hcapLine)
      addEdge(`${awayPlayer.name} ${invLine >= 0 ? '+' : ''}${invLine.toFixed(1)} Legs`, 1 - pHcap, oddsHcapAway)
    }

    const ouLeg = projection.total_legs_ou?.[activeLegsLine]
    if (ouLeg) {
      addEdge(`Total Legs Over ${activeLegsLine}`, ouLeg.over, oddsLegsOver)
      addEdge(`Total Legs Under ${activeLegsLine}`, ouLeg.under, oddsLegsUnder)
    }

    const ou180 = projection.total_180s_ou?.[active180Line]
    if (ou180) {
      addEdge(`Total 180s Over ${active180Line}`, ou180.over, odds180Over)
      addEdge(`Total 180s Under ${active180Line}`, ou180.under, odds180Under)
    }
    return out.sort((a, b) => b.evPct - a.evPct)
  }, [
    projection, homePlayer, awayPlayer,
    oddsHome, oddsAway, hcapLine, oddsHcapHome, oddsHcapAway,
    activeLegsLine, oddsLegsOver, oddsLegsUnder,
    active180Line, odds180Over, odds180Under,
  ])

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

  if (loading) {
    return <div className="loading">🎯 Loading Darts Power Index & Analytics…</div>
  }

  if (!rankingsPayload || players.length === 0) {
    return (
      <div className="empty-state">
        <div className="icon">🎯</div>
        <p>Darts Power Index not synced yet. Run <code>python darts/run_darts_daily.py</code> to generate data.</p>
      </div>
    )
  }

  const upcomingMatches = dailyPayload?.upcoming_matches || []
  const recentMatches = dailyPayload?.recent_matches || []
  const latestEvent = dailyPayload?.latest_event || {}

  const boardMatchesToShow = (upcomingMatches.length > 0 ? upcomingMatches : recentMatches).filter(m => {
    if (boardFilter === 'strong') return m.alignment === 'STRONG' || Math.max(m.p_home_win, m.p_away_win) >= 0.65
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
            {players.length} Tour players · Top-Down DP (Skill + Fir9 &ldquo;SIERA&rdquo; + Hold/Break Log5 + Elo)
          </p>
        </div>

        <div className="trank-tabs">
          <button
            className={`trank-tab ${subTab === 'calculator' ? 'active' : ''}`}
            onClick={() => setSubTab('calculator')}
          >
            🎯 Matchup & EV Calculator
          </button>
          <button
            className={`trank-tab ${subTab === 'boards' ? 'active' : ''}`}
            onClick={() => setSubTab('boards')}
          >
            📅 {upcomingMatches.length > 0 ? `Live Board (${upcomingMatches.length})` : `Latest Event (${recentMatches.length})`}
          </button>
          <button
            className={`trank-tab ${subTab === 'power' ? 'active' : ''}`}
            onClick={() => setSubTab('power')}
          >
            📊 D-Index Power Rankings
          </button>
        </div>
      </div>

      {/* TAB 1: INTERACTIVE MATCHUP & SPORTSBOOK EV CALCULATOR */}
      {subTab === 'calculator' && projection && homePlayer && awayPlayer && (
        <div className="darts-calc-grid">
          {/* Left: Selector + Tale of the Tape */}
          <div className="darts-card">
            <div className="darts-card-title">Matchup Setup & Pre-Match Profile</div>
            <div className="darts-selectors">
              <div className="darts-field">
                <label>Player A (Home)</label>
                <select className="control-select" value={homePlayer.name} onChange={e => setHomeQuery(e.target.value)}>
                  {sortedPlayersAlpha.map(p => (
                    <option key={p.name} value={p.name}>
                      #{p.rank_overall} {p.name} ({p.three_da.toFixed(1)} · {p.matches_played}m)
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
                  {sortedPlayersAlpha.map(p => (
                    <option key={p.name} value={p.name}>
                      #{p.rank_overall} {p.name} ({p.three_da.toFixed(1)} · {p.matches_played}m)
                    </option>
                  ))}
                </select>
              </div>
              <div className="darts-field">
                <label>Format</label>
                <select className="control-select" value={bestOf} onChange={e => setBestOf(Number(e.target.value))}>
                  <option value={9}>Best of 9 (First to 5)</option>
                  <option value={11}>Best of 11 (First to 6)</option>
                  <option value={13}>Best of 13 (First to 7)</option>
                  <option value={15}>Best of 15 (First to 8)</option>
                  <option value={19}>Best of 19 (First to 10)</option>
                </select>
              </div>
            </div>

            {/* Tale of the Tape */}
            <table className="trank-table" style={{ marginTop: 10 }}>
              <thead>
                <tr>
                  <th className="trank-th">Metric</th>
                  <th className="trank-th">{homePlayer.name}</th>
                  <th className="trank-th">{awayPlayer.name}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Composite Skill / Rank', `${homePlayer.composite_skill.toFixed(2)} (#${homePlayer.rank_overall})`, `${awayPlayer.composite_skill.toFixed(2)} (#${awayPlayer.rank_overall})`],
                  ['Elo Rating (Matches)', `${homePlayer.elo.toFixed(0)} (${homePlayer.matches_played})`, `${awayPlayer.elo.toFixed(0)} (${awayPlayer.matches_played})`],
                  ['3DA (Season / L12)', `${homePlayer.three_da.toFixed(2)} / ${homePlayer.three_da_recent.toFixed(2)}`, `${awayPlayer.three_da.toFixed(2)} / ${awayPlayer.three_da_recent.toFixed(2)}`],
                  ['First-9 Avg (SIERA)', homePlayer.fir9.toFixed(2), awayPlayer.fir9.toFixed(2)],
                  ['Checkout (COE%)', `${homePlayer.coe_pct.toFixed(1)}%`, `${awayPlayer.coe_pct.toFixed(1)}%`],
                  ['Base Hold / Break %', `${homePlayer.hold_pct.toFixed(1)}% / ${homePlayer.break_pct.toFixed(1)}%`, `${awayPlayer.hold_pct.toFixed(1)}% / ${awayPlayer.break_pct.toFixed(1)}%`],
                  ['Matchup Expected Hold%', `${(projection.p_home_hold * 100).toFixed(1)}%`, `${(projection.p_away_hold * 100).toFixed(1)}%`],
                  ['180s / Leg (Avg Win Darts)', `${homePlayer.r180_per_leg.toFixed(3)} (${homePlayer.avg_win_darts.toFixed(1)}d)`, `${awayPlayer.r180_per_leg.toFixed(3)} (${awayPlayer.avg_win_darts.toFixed(1)}d)`],
                ].map(([lbl, v1, v2]) => (
                  <tr key={lbl} className="trank-row">
                    <td className="trank-td" style={{ textAlign: 'left', fontWeight: 600 }}>{lbl}</td>
                    <td className="trank-td trank-mono trank-bold">{v1}</td>
                    <td className="trank-td trank-mono trank-bold">{v2}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Fair Odds & Top Scorelines */}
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
                <div className="darts-kpi-lbl">Expected Legs</div>
                <div className="darts-kpi-val">{projection.expected_legs.toFixed(2)}</div>
                <div className="darts-kpi-sub">O {activeLegsLine}: {(projection.total_legs_ou[activeLegsLine]?.over * 100).toFixed(1)}%</div>
              </div>
              <div className="darts-kpi">
                <div className="darts-kpi-lbl">Expected 180s</div>
                <div className="darts-kpi-val">{projection.expected_180s.toFixed(2)}</div>
                <div className="darts-kpi-sub">O {active180Line}: {(projection.total_180s_ou[active180Line]?.over * 100).toFixed(1)}%</div>
              </div>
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

          {/* Right: Sportsbook EV Edge Scanner */}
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
                  Leg Handicap (Home)
                  <select className="darts-mini-select" value={hcapLine} onChange={e => setHcapLine(e.target.value)}>
                    {['-3.5', '-2.5', '-1.5', '+1.5', '+2.5', '+3.5'].map(l => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div className="darts-odds-row">
                  <input className="darts-input" placeholder={`Home ${hcapLine} Odds`} value={oddsHcapHome} onChange={e => setOddsHcapHome(e.target.value)} />
                  <input className="darts-input" placeholder="Away Opposite Odds" value={oddsHcapAway} onChange={e => setOddsHcapAway(e.target.value)} />
                </div>
              </div>

              <div className="darts-odds-group">
                <div className="darts-odds-hdr">
                  Total Legs O/U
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
                Quick Fair Reference — Total Legs & 180s Lines:
                <div className="darts-quick-grid">
                  {legLinesAvailable.map(l => {
                    const v = projection.total_legs_ou[l]
                    return (
                      <div key={`leg-${l}`} className="darts-quick-row">
                        <span>Legs {l}</span>
                        <span>O {(v.over * 100).toFixed(1)}% ({(1 / Math.max(v.over, 1e-4)).toFixed(2)})</span>
                        <span>U {(v.under * 100).toFixed(1)}% ({(1 / Math.max(v.under, 1e-4)).toFixed(2)})</span>
                      </div>
                    )
                  })}
                  {['3.5', '4.5', '5.5', '6.5'].map(l => {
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
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DAILY / RECENT BOARDS */}
      {subTab === 'boards' && (
        <>
          <div className="trank-header-card">
            <div className="trank-title-block">
              <h2>
                {upcomingMatches.length > 0
                  ? `Live / Scheduled DartConnect Board (${upcomingMatches.length} Matches)`
                  : `Latest Graded PDC Event: ${latestEvent.event_name || 'N/A'} (${latestEvent.match_date || ''})`}
              </h2>
              {upcomingMatches.length === 0 && latestEvent.evaluated_min5 > 0 && (
                <p>
                  Strict Zero-Lookahead Verification: <b>{latestEvent.correct_min5}/{latestEvent.evaluated_min5}</b> ({latestEvent.accuracy_min5_pct}%) Winners
                  {latestEvent.strong_n > 0 && ` · STRONG Tier: ${latestEvent.strong_correct}/${latestEvent.strong_n} (${latestEvent.strong_accuracy_pct}%)`}
                </p>
              )}
            </div>
            <div className="trank-filters">
              <button className={`trank-tab ${boardFilter === 'all' ? 'active' : ''}`} onClick={() => setBoardFilter('all')}>
                All Matches ({(upcomingMatches.length > 0 ? upcomingMatches : recentMatches).length})
              </button>
              <button className={`trank-tab ${boardFilter === 'strong' ? 'active' : ''}`} onClick={() => setBoardFilter('strong')}>
                High Confidence (≥65%)
              </button>
            </div>
          </div>

          <div className="trank-table-scroll">
            <table className="trank-table">
              <thead>
                <tr>
                  <th className="trank-th">Round</th>
                  <th className="trank-th">Matchup (Home vs Away)</th>
                  <th className="trank-th">Model Prob</th>
                  <th className="trank-th">Fair Odds</th>
                  <th className="trank-th">Exp Legs</th>
                  <th className="trank-th">Exp 180s</th>
                  <th className="trank-th">Tier</th>
                  <th className="trank-th">Result / Load</th>
                </tr>
              </thead>
              <tbody>
                {boardMatchesToShow.map((m, i) => {
                  const act = m.actual
                  return (
                    <tr key={`${m.home}-${m.away}-${i}`} className="trank-row">
                      <td className="trank-td trank-mono">{m.round_code || `BO${2 * m.race_to - 1}`}</td>
                      <td className="trank-td trank-team-cell">
                        <div className="trank-team-name">
                          <span style={m.pick === m.home ? { color: '#38bdf8' } : {}}>{m.home}</span>
                          {' vs '}
                          <span style={m.pick === m.away ? { color: '#38bdf8' } : {}}>{m.away}</span>
                        </div>
                        <div className="trank-league-sub">
                          3DA: {m.profiles?.home?.three_da?.toFixed(1)} vs {m.profiles?.away?.three_da?.toFixed(1)} ·
                          Fir9: {m.profiles?.home?.fir9?.toFixed(1)} vs {m.profiles?.away?.fir9?.toFixed(1)}
                        </div>
                      </td>
                      <td className="trank-td trank-mono trank-bold">
                        {(m.p_home_win * 100).toFixed(1)}% / {(m.p_away_win * 100).toFixed(1)}%
                      </td>
                      <td className="trank-td trank-mono">
                        {m.fair_odds_home.toFixed(2)} / {m.fair_odds_away.toFixed(2)}
                      </td>
                      <td className="trank-td trank-mono">{m.expected_legs.toFixed(2)}</td>
                      <td className="trank-td trank-mono">{m.expected_180s.toFixed(2)}</td>
                      <td className="trank-td">
                        <span className={`trank-tier-pill ${m.alignment === 'STRONG' ? 'trank-tier-s' : (m.alignment === 'LEAN' ? 'trank-tier-b' : '')}`}>
                          {m.alignment}
                        </span>
                      </td>
                      <td className="trank-td trank-mono">
                        {act ? (
                          <span className={act.correct ? 'trank-pos-hi trank-bold' : 'trank-neg'}>
                            {act.home_legs}-{act.away_legs} ({act.total_180s}x180) {act.correct ? '✓' : '✗'}
                          </span>
                        ) : (
                          <button
                            className="control-btn"
                            onClick={() => {
                              setHomeQuery(m.home)
                              setAwayQuery(m.away)
                              setBestOf(2 * m.race_to - 1)
                              setSubTab('calculator')
                            }}
                          >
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
              Click any row to load Player A / Switch to Matchup Calculator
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
