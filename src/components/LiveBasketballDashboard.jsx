import React, { useState, useEffect, useRef } from 'react';
import { fetchLiveGistFeed, isLiveEngineOnline, formatLiveUpdatedTime } from '../api';
import './LiveBasketballDashboard.css';

const ENGINE_STALE_THRESHOLD_MS = 5 * 60 * 1000;
const MANUAL_LINES_STORAGE_KEY = 'live_bball_manual_lines_v1';
const LIVE_EDGE_MIN_PTS = 3.0;

function loadSavedManualLines() {
  try {
    const raw = localStorage.getItem(MANUAL_LINES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function evaluateGameLiveEdge(game, manualEntry) {
  const ht = game?.halftime_projection;
  if (!ht) return null;

  const manualLineVal = manualEntry?.line !== undefined && manualEntry.line !== ''
    ? parseFloat(manualEntry.line)
    : NaN;
  const hasManual = Number.isFinite(manualLineVal) && manualLineVal > 0;

  let mode = manualEntry?.mode || '2H';
  let liveLine = hasManual ? manualLineVal : null;
  let source = hasManual ? 'manual' : null;

  // Only trust automated live_market when explicitly flagged as real in-play odds
  if (!hasManual && game?.live_market?.has_live_odds && game.live_market.market_total > 0) {
    mode = 'FG';
    liveLine = game.live_market.market_total;
    source = game.live_market.bookmaker || 'Live';
  }

  if (liveLine == null) return null;

  const projVal = mode === '2H' ? ht.proj_h2 : ht.proj_final;
  if (projVal == null) return null;

  const edge = Math.round((projVal - liveLine) * 10) / 10;
  const absEdge = Math.abs(edge);
  const marketTag = mode === '2H' ? '2H' : 'LIVE';

  let direction = 'PASS';
  let pick = `PASS (<${LIVE_EDGE_MIN_PTS} pt)`;
  let actionable = false;
  if (edge >= LIVE_EDGE_MIN_PTS) {
    direction = 'OVER';
    pick = `OVER ${marketTag}`;
    actionable = true;
  } else if (edge <= -LIVE_EDGE_MIN_PTS) {
    direction = 'UNDER';
    pick = `UNDER ${marketTag}`;
    actionable = true;
  }

  const label = direction === 'PASS' ? 'PASS' : `${direction} ${marketTag}`;
  const reason = `${mode === '2H' ? '2H Model' : 'Final Proj'} ${projVal.toFixed(1)} vs Live ${marketTag} ${liveLine} (${edge > 0 ? `+${edge.toFixed(1)}` : edge.toFixed(1)} pts)`;

  return {
    game_id: game.game_id,
    matchup: `${game.home_team} vs ${game.away_team}`,
    league: game.league,
    status: game.status,
    scores: `${game.scores?.home ?? '—'}-${game.scores?.away ?? '—'}`,
    mode,
    projVal,
    liveLine,
    edge,
    absEdge,
    direction,
    actionable,
    signal: label,
    pick,
    reason,
    source,
  };
}

export default function LiveBasketballDashboard() {
  const [liveData, setLiveData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filterMode, setFilterMode] = useState('all'); // 'alerts', 'all', 'ht'
  const [expandedGameId, setExpandedGameId] = useState(null);
  const [manualLines, setManualLines] = useState(loadSavedManualLines);
  const hasAutoSelectedAlerts = useRef(false);

  const GIST_ID = import.meta.env.VITE_LIVE_GIST_ID;

  const updateManualLine = (gameId, patch) => {
    setManualLines(prev => {
      const current = prev[gameId] || { mode: '2H', line: '' };
      const next = { ...prev, [gameId]: { ...current, ...patch } };
      try { localStorage.setItem(MANUAL_LINES_STORAGE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const clearManualLine = (gameId) => {
    setManualLines(prev => {
      const next = { ...prev };
      delete next[gameId];
      try { localStorage.setItem(MANUAL_LINES_STORAGE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const toggleExpand = (gid) => {
    setExpandedGameId(prev => prev === gid ? null : gid);
  };

  useEffect(() => {
    const fetchData = async () => {
      let { data } = await fetchLiveGistFeed({
        gistId: GIST_ID,
        gistFilename: 'live_basketball.json',
        fallbackUrls: ['/data/basketball/live_inplay_predictions.json'],
      });

      // Fallback standby state so the radar stays gracefully connected
      if (!data) {
        data = {
          updated_at: null,
          active_games_count: 0,
          alerts_count: 0,
          alerts: [],
          games: []
        };
      }

      setLiveData(data);
      setError(null);
      // Only auto-open Alerts tab if the backend has genuine verified live-odds alerts
      const hasVerifiedLiveAlerts = (data.games || []).some(
        g => g.live_market?.has_live_odds && g.signals?.length > 0
      );
      if (!hasAutoSelectedAlerts.current && hasVerifiedLiveAlerts) {
        hasAutoSelectedAlerts.current = true;
        setFilterMode('alerts');
      }
      setLoading(false);
    };

    fetchData();
    const interval = setInterval(fetchData, 30000); // 30s live poll
    return () => clearInterval(interval);
  }, [GIST_ID]);

  if (loading) {
    return (
      <div className="bball-live-loading">
        <div className="radar-ping"></div>
        <span>Connecting to Basketball In-Play Engine...</span>
      </div>
    );
  }

  if (error && !liveData) {
    return <div className="bball-live-error">{error}</div>;
  }

  const engineOnline = isLiveEngineOnline(liveData, ENGINE_STALE_THRESHOLD_MS);
  const allGames = liveData?.games || [];
  const evalByGameId = {};
  const actionableAlerts = [];
  for (const g of allGames) {
    const ev = evaluateGameLiveEdge(g, manualLines[g.game_id]);
    if (ev) {
      evalByGameId[g.game_id] = ev;
      if (ev.actionable) {
        actionableAlerts.push(ev);
      }
    }
  }
  const htGames = allGames.filter(g => g.status === 'HT');

  const filteredGames = filterMode === 'ht' ? htGames : allGames;

  return (
    <div className="bball-live-dashboard">
      {/* ── Top Header Bar ── */}
      <div className="bball-live-header">
        <div className="header-title-box">
          <h2>
            <span className="radar-ping"></span>
            🏀 LIVE IN-PLAY &amp; HALFTIME RADAR
          </h2>
          <span className="header-subtitle">
            Quarter Breakdown · Halftime Mean Reversion Model · Sportsbook Odds Edge
          </span>
        </div>

        <div className="bball-live-controls">
          <button
            className={`filter-btn ${filterMode === 'alerts' ? 'active' : ''}`}
            onClick={() => setFilterMode('alerts')}
          >
            🔥 Actionable Alerts ({actionableAlerts.length})
          </button>
          <button
            className={`filter-btn ${filterMode === 'ht' ? 'active' : ''}`}
            onClick={() => setFilterMode('ht')}
          >
            ⏱️ Halftime ({htGames.length})
          </button>
          <button
            className={`filter-btn ${filterMode === 'all' ? 'active' : ''}`}
            onClick={() => setFilterMode('all')}
          >
            All Live Games ({allGames.length})
          </button>
        </div>
      </div>

      {/* ── Status Bar ── */}
      <div className="bball-live-meta">
        <div className="meta-left">
          <span className={`status-indicator ${engineOnline ? 'online' : 'standby'}`}></span>
          <span>
            {engineOnline ? 'Live Polling Active' : 'Offline / Standby'}
          </span>
          <span className="meta-divider">•</span>
          <span>Last Updated: {formatLiveUpdatedTime(liveData?.updated_at)}</span>
        </div>
        <div className="meta-right">
          <span>Tracking <strong>{allGames.length}</strong> matches across active leagues</span>
        </div>
      </div>

      {/* ── Prominent Actionable Live-Line Alerts View ── */}
      {filterMode === 'alerts' && actionableAlerts.length > 0 && (
        <div className="bball-alerts-section">
          <div className="alerts-heading">
            <span className="alert-fire-icon">🚨</span>
            <h3>HIGH-CONVICTION IN-PLAY SIGNALS</h3>
          </div>
          <div className="alerts-grid">
            {actionableAlerts.map((alt) => {
              const cardClass = alt.direction === 'OVER' ? 'bounce-over' : 'fade-under';

              return (
                <div key={alt.game_id} className={`alert-card ${cardClass}`}>
                  <div className="alert-top">
                    <span className="alert-badge">{alt.signal}</span>
                    <span className="alert-league">{alt.league}</span>
                  </div>

                  <div className="alert-matchup">
                    <h4>{alt.matchup}</h4>
                    <div className="alert-score-badge">
                      <span>{alt.scores}</span>
                      <span className="score-status">{alt.status}</span>
                    </div>
                  </div>

                  <p className="alert-reason">{alt.reason}</p>

                  <div className="alert-numbers">
                    <div className="num-box">
                      <span className="num-lbl">{alt.mode === '2H' ? '2H Proj' : 'Final Proj'}</span>
                      <span className="num-val">{alt.projVal.toFixed(1)}</span>
                    </div>
                    <div className="num-box">
                      <span className="num-lbl">Live {alt.mode}</span>
                      <span className="num-val line">{alt.liveLine}</span>
                    </div>
                    <div className="num-box">
                      <span className="num-lbl">Edge</span>
                      <span className={`num-val edge ${alt.edge > 0 ? 'pos' : 'neg'}`}>
                        {alt.edge > 0 ? `+${alt.edge.toFixed(1)}` : alt.edge.toFixed(1)}
                      </span>
                    </div>
                    <div className="num-box pick-box">
                      <span className="num-lbl">Pick</span>
                      <span className="num-val pick">{alt.pick}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Empty State ── */}
      {((filterMode === 'alerts' && actionableAlerts.length === 0) || (filterMode !== 'alerts' && filteredGames.length === 0)) && (
        <div className="bball-empty-state">
          <div className="empty-radar-icon">📡</div>
          <h3>{filterMode === 'alerts' ? 'No Live-Line Alerts Active' : 'No Live Games Under Current Filter'}</h3>
          <p>
            {filterMode === 'alerts'
              ? 'No automated live odds feed is connected yet. Enter a live 2H or Full-Game sportsbook line on any Halftime/2H card under "All Live Games" to detect ±3.0 pt edges.'
              : filterMode === 'ht'
                ? 'No games currently at Halftime. Switch to "All Live Games" to see active quarters.'
                : 'The In-Play Engine is continuously monitoring global tip-offs.'}
          </p>
        </div>
      )}

      {/* ── Main In-Play Games Grid (Halftime & All Live Games tabs) ── */}
      {filterMode !== 'alerts' && filteredGames.length > 0 && (
        <div className="bball-games-grid">
          {filteredGames.map((game) => {
            const isHT = game.status === 'HT';
            const liveEval = evalByGameId[game.game_id];
            const isPaceWatch = ['HOT 1H PACE', 'COLD 1H TEMPO', 'BLOWOUT WATCH'].includes(game.primary_signal);
            const hasActiveBet = Boolean(liveEval?.actionable);
            const htProj = game.halftime_projection;
            const liveMkt = game.live_market;
            const preLine = game.pregame?.market_total ?? liveMkt?.pregame_total;
            const paceVsPregame = (htProj && preLine != null)
              ? Math.round((htProj.proj_final - preLine) * 10) / 10
              : null;
            const manualEntry = manualLines[game.game_id] || { mode: '2H', line: '' };
            const isExpanded = expandedGameId === game.game_id;

            return (
              <div
                key={game.game_id}
                className={`bball-game-card ${isHT ? 'halftime-card' : ''} ${hasActiveBet ? 'signal-card' : ''}`}
                onClick={() => toggleExpand(game.game_id)}
              >
                {/* Card Header */}
                <div className="card-header">
                  <div className="header-left-meta">
                    <span className={`status-pill ${isHT ? 'status-ht' : 'status-live'}`}>
                      {isHT ? 'HALF TIME' : game.status} {game.timer ? `· ${game.timer}` : ''}
                    </span>
                    <span className="league-pill">{game.league}</span>
                  </div>
                  {hasActiveBet ? (
                    <span className="card-signal-pill">{liveEval.pick}</span>
                  ) : isPaceWatch ? (
                    <span className="card-pace-pill">{game.primary_signal}</span>
                  ) : null}
                </div>

                {/* Teams & Score Box */}
                <div className="card-teams-box">
                  <div className="team-row">
                    <span className="team-name">{game.home_team}</span>
                    <span className={`team-pts ${game.scores?.home > game.scores?.away ? 'leading' : ''}`}>
                      {game.scores?.home ?? '—'}
                    </span>
                  </div>
                  <div className="team-row">
                    <span className="team-name">{game.away_team}</span>
                    <span className={`team-pts ${game.scores?.away > game.scores?.home ? 'leading' : ''}`}>
                      {game.scores?.away ?? '—'}
                    </span>
                  </div>
                  <div className="match-total-pill">
                    Total: <strong>{game.scores?.total ?? '—'}</strong>
                    {game.scores?.margin != null && (
                      <span className="margin-pill">Δ {game.scores.margin}</span>
                    )}
                  </div>
                </div>

                {/* Quarter Scoring Strip */}
                <div className="quarters-strip">
                  {['quarter_1', 'quarter_2', 'quarter_3', 'quarter_4'].map((qKey, qIdx) => {
                    const qData = game.scores?.[qKey];
                    const label = `Q${qIdx + 1}`;
                    const hasScores = qData && qData.home != null && qData.away != null;

                    return (
                      <div key={qKey} className={`q-col ${hasScores ? 'played' : 'empty'}`}>
                        <span className="q-label">{label}</span>
                        <span className="q-score">
                          {hasScores ? `${qData.home}-${qData.away}` : '—'}
                        </span>
                        <span className="q-total">
                          {hasScores ? `(${qData.total})` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Halftime Regression Box */}
                {htProj && (
                  <div className="halftime-projection-box">
                    <div className="ht-header">
                      <span>1H Pace Deviation</span>
                      <span className={`ht-delta-badge ${htProj.h1_delta > 0 ? 'hot' : 'cold'}`}>
                        {htProj.h1_delta > 0 ? `+${htProj.h1_delta.toFixed(1)} pts Hot` : `${htProj.h1_delta.toFixed(1)} pts Cold`}
                      </span>
                    </div>

                    <div className="ht-stats-row">
                      <div className="ht-stat-item">
                        <span className="stat-sub">1H Actual</span>
                        <span className="stat-num">{htProj.h1_actual}</span>
                      </div>
                      <div className="ht-stat-arrow">➔</div>
                      <div className="ht-stat-item">
                        <span className="stat-sub">2H Model Proj</span>
                        <span className="stat-num highlight">{htProj.proj_h2?.toFixed(1)}</span>
                      </div>
                      <div className="ht-stat-item">
                        <span className="stat-sub">Final Proj</span>
                        <span className="stat-num">{htProj.proj_final?.toFixed(1)}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Pre-Game Baseline Reference */}
                {preLine != null && (
                  <div className="live-odds-strip">
                    <div className="odds-item">
                      <span className="odds-lbl">Pre-Game Line</span>
                      <span className="odds-val">{preLine}</span>
                    </div>
                    {paceVsPregame != null && (
                      <div className="odds-item">
                        <span className="odds-lbl">Proj vs Pre-Game</span>
                        <span className={`odds-val ${paceVsPregame > 0 ? 'edge-pos' : 'edge-neg'}`}>
                          {paceVsPregame > 0 ? `+${paceVsPregame.toFixed(1)}` : paceVsPregame.toFixed(1)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Manual Live Line Calculator (Required to Emit BET/PICK Alerts) */}
                {htProj && (
                  <div
                    className="live-line-calc"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="calc-controls">
                      <div className="calc-mode-toggle">
                        <button
                          type="button"
                          className={`calc-mode-btn ${manualEntry.mode === '2H' ? 'active' : ''}`}
                          onClick={() => updateManualLine(game.game_id, { mode: '2H' })}
                        >
                          2H
                        </button>
                        <button
                          type="button"
                          className={`calc-mode-btn ${manualEntry.mode === 'FG' ? 'active' : ''}`}
                          onClick={() => updateManualLine(game.game_id, { mode: 'FG' })}
                        >
                          FG
                        </button>
                      </div>
                      <input
                        type="number"
                        step="0.5"
                        className="calc-line-input"
                        placeholder={`Live ${manualEntry.mode} line...`}
                        value={manualEntry.line}
                        onChange={(e) => updateManualLine(game.game_id, { line: e.target.value })}
                      />
                      {manualEntry.line !== '' && (
                        <button
                          type="button"
                          className="calc-clear-btn"
                          title="Clear live line"
                          onClick={() => clearManualLine(game.game_id)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                    {liveEval && (
                      <div className="calc-result-row">
                        <span className={`odds-val ${liveEval.edge > 0 ? 'edge-pos' : 'edge-neg'}`}>
                          Edge: {liveEval.edge > 0 ? `+${liveEval.edge.toFixed(1)}` : liveEval.edge.toFixed(1)}
                        </span>
                        <span className={`calc-pick-badge ${liveEval.actionable ? (liveEval.direction === 'OVER' ? 'pick-over' : 'pick-under') : 'pick-pass'}`}>
                          {liveEval.pick}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Expand / Collapse Indicator */}
                <div className="expand-indicator">
                  <span>{isExpanded ? '▲ Hide Analysis' : '▼ View Model Details'}</span>
                </div>

                {/* Detailed Expanded Drawer */}
                {isExpanded && (
                  <div className="game-expanded-drawer">
                    {game.pregame && (
                      <div className="expanded-section">
                        <h5>Pregame Expectation</h5>
                        <div className="pregame-meta-row">
                          <span>Model Total: <strong>{game.pregame.model_total?.toFixed(1) || '—'}</strong></span>
                          <span>Market Total: <strong>{game.pregame.market_total || '—'}</strong></span>
                          <span>Band: <strong>{game.pregame.confidence || '—'}</strong></span>
                        </div>
                      </div>
                    )}

                    {game.pace_note && (
                      <div className="expanded-section">
                        <h5>Pace Summary</h5>
                        <p className="sig-reason">{game.pace_note}</p>
                      </div>
                    )}

                    {liveEval && (
                      <div className="expanded-section">
                        <h5>Live-Line Evaluation ({liveEval.source === 'manual' ? 'Manual Line' : liveEval.source})</h5>
                        <div className="sig-detail-item">
                          <div className="sig-head">
                            <span className="sig-badge">{liveEval.signal}</span>
                            <span className="sig-pick-pill">{liveEval.pick}</span>
                          </div>
                          <p className="sig-reason">{liveEval.reason}</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

