import { flagFor } from '../utils'
import MatchRow from './MatchRow'
import BasketballRow from './BasketballRow'

export default function LeagueGroup({ group, sport, teamLeaderboard, standingsByLeague = {}, bIndexMap = null, filterMc = 'all', filterHcpEv = false, filterMcEdge = 'all', filterFibaEdge = 'all', compactMode = false }) {
  const { league, country, games, stats, league_id } = group
  const isFootball = sport === 'football'
  const lidNum = Number(league_id)
  const standingsKey = (lidNum >= 11600 && lidNum <= 11699) ? '116' : ((lidNum >= 42300 && lidNum <= 42399) ? '423' : String(league_id ?? ''))
  const leagueStandings = standingsByLeague?.[standingsKey] || standingsByLeague?.[String(league_id ?? '')] || []
  // Does any game today in this league have an ADV prediction?
  const leagueHasAdv = !isFootball && games.some(g => {
    const p = g.predictions?.adv || g.predictions?.srs || g
    return p.adv_total != null || Boolean(g.predictions?.adv)
  })

  return (
    <div>
      {/* League header */}
      <div className={`league-header ${sport}`}>
        <div className="league-name" style={{ gridColumn: '1 / 3', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span>{flagFor(country)}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {(country || '').toUpperCase()} — {(league || '').toUpperCase()}
            {!isFootball && games && games.length > 0 && games[0].mbet_threshold && (
              <span style={{ fontSize: 10, color: '#94a3b8', fontWeight: 800, padding: '2px 6px', background: '#f1f5f9', borderRadius: 4 }}>
                MBET {games[0].mbet_threshold}
              </span>
            )}
          </span>
          {isFootball && stats && (stats.btts_plays > 0) && (
            <span className="league-stats-info" style={{ 
              fontSize: 11, 
              padding: '2px 8px', 
              background: stats.btts_roi > 0 ? '#f0fdf4' : '#fef2f2', 
              color: stats.btts_roi > 0 ? '#15803d' : '#b91c1c',
              borderRadius: 4, 
              whiteSpace: 'nowrap',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              border: `1px solid ${stats.btts_roi > 0 ? '#bbf7d0' : '#fecaca'}`
            }}>
              BTTS: {stats.btts_roi > 0 ? '+' : ''}{stats.btts_roi} U ({stats.btts_hit_rate}%)
            </span>
          )}

          {isFootball && stats && (stats.draw_tier === 'ELITE' || stats.draw_tier === 'HIGH' || (stats.regressed_draw_rate || 0) >= 27.0 || (stats.raw_draw_rate || 0) >= 28.5) && (
            <span className="league-stats-info" style={{ 
              fontSize: 11, 
              padding: '2px 8px', 
              background: stats.draw_tier === 'ELITE' ? '#f5f3ff' : '#f0fdfa', 
              color: stats.draw_tier === 'ELITE' ? '#7c3aed' : '#0d9488',
              borderRadius: 4, 
              whiteSpace: 'nowrap',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              border: `1px solid ${stats.draw_tier === 'ELITE' ? '#ddd6fe' : '#99f6e4'}`
            }} title={`Actual Draw Rate: ${stats.raw_draw_rate}% (${stats.actual_draws}/${stats.actual_games} games). Bayesian Regressed: ${stats.regressed_draw_rate}%`}>
              {'\u2696\uFE0F'} {stats.draw_tier === 'ELITE' ? 'Elite Draw' : 'High Draw'}: {stats.raw_draw_rate || stats.regressed_draw_rate}%
              {(stats.draw_plays || 0) >= 3 && ` (Model: ${stats.draw_hit_rate}%)`}
            </span>
          )}

          {!isFootball && stats && (() => {
            const renderStats = (modelName, mStats) => {
              if (!mStats || mStats.graded_totals === 0) return null
              const mape = mStats.mape ?? 0
              const mae  = mStats.mae ?? null
              const signed = mStats.avg_signed_delta ?? null
              const isAdv    = modelName === 'ADV'
              const bg       = isAdv ? '#eff6ff' : '#f0f9ff'
              const color    = isAdv ? '#1d4ed8' : '#0369a1'
              const border   = isAdv ? '#bfdbfe' : '#bae6fd'
              const mapeColor = mape <= 6.5 ? '#15803d' : mape <= 10.0 ? '#d97706' : '#b91c1c'
              
              const tierTooltip = [
                mStats.bullseyes  > 0 ? `🎯×${mStats.bullseyes}`  : null,
                mStats.excellents > 0 ? `🟢×${mStats.excellents}` : null,
                mStats.solids     > 0 ? `🟡×${mStats.solids}`     : null,
                mStats.misses     > 0 ? `🟠×${mStats.misses}`     : null,
                mStats.busts      > 0 ? `🔴×${mStats.busts}`      : null,
              ].filter(Boolean).join('  ')

              return (
                <div key={modelName} className="league-stats-info" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 6px', background: bg, border: `1px solid ${border}`, borderRadius: 4 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, color: color }}>{modelName}</span>
                  <span title={tierTooltip || undefined} style={{ fontSize: 11, fontWeight: 700, color: mapeColor, whiteSpace: 'nowrap', cursor: 'default' }}>
                    MAPE {mape.toFixed(1)}% <span style={{ fontWeight: 400, fontSize: 10, color: '#94a3b8' }}>({mStats.graded_totals}g)</span>
                  </span>
                  {mae !== null && (
                    <span className="league-stats-mae" style={{ fontSize: 11, fontWeight: 600, color: '#475569', whiteSpace: 'nowrap', borderLeft: `1px solid ${border}`, paddingLeft: 6 }}>
                      MAE {mae.toFixed(1)}
                    </span>
                  )}
                  {signed !== null && (
                    <span className="league-stats-delta" title={signed > 0 ? "Model undershoots, game goes OVER" : "Model overshoots, game goes UNDER"} style={{ fontSize: 11, fontWeight: 600, color: signed > 0 ? '#b91c1c' : signed < 0 ? '#15803d' : '#475569', whiteSpace: 'nowrap', borderLeft: `1px solid ${border}`, paddingLeft: 6, cursor: 'help' }}>
                      ±Δ {signed > 0 ? '+' : ''}{signed.toFixed(1)}
                    </span>
                  )}
                  {mStats.volatility_index !== null && mStats.volatility_index !== undefined && (
                    <span className="league-stats-volatility" title="Volatility (Standard Deviation). <9.0 is highly consistent!" style={{ fontSize: 11, fontWeight: 800, color: mStats.volatility_index > 14.0 ? '#ef4444' : mStats.volatility_index < 9.0 ? '#16a34a' : '#64748b', whiteSpace: 'nowrap', borderLeft: `1px solid ${border}`, paddingLeft: 6, cursor: 'help' }}>
                      σ {mStats.volatility_index.toFixed(1)}
                    </span>
                  )}
                </div>
              )
            }

            const renderTierBadge = () => {
              const tier = stats.league_tier
              if (!tier) return null
              const rw = stats.recent_ou_w ?? 0
              const rl = stats.recent_ou_l ?? 0
              const useRecent = (rw + rl) >= 5
              const ouW = useRecent ? rw : (stats.ou_w ?? 0)
              const ouL = useRecent ? rl : (stats.ou_l ?? 0)
              const ouN = ouW + ouL
              const ouWr = useRecent ? stats.recent_ou_win_rate : stats.ou_win_rate
              const recTxt = ouN > 0 ? `${ouW}-${ouL}${ouWr != null ? ` (${ouWr}%)` : ''}` : null

              const TIER_STYLES = {
                TIER_S:     { label: '⭐ TIER S', bg: '#f0fdf4', color: '#15803d', border: '#86efac' },
                TIER_A:     { label: '🟢 TIER A', bg: '#ecfdf5', color: '#047857', border: '#6ee7b7' },
                TIER_B:     { label: '🟡 TIER B', bg: '#f8fafc', color: '#475569', border: '#cbd5e1' },
                TIER_C:     { label: '🟠 TIER C', bg: '#fffbeb', color: '#b45309', border: '#fcd34d' },
                TIER_F:     { label: '⛔ FADE',   bg: '#fef2f2', color: '#b91c1c', border: '#fca5a5' },
                UNPROVEN:   { label: '🧪 <10G',   bg: '#f8fafc', color: '#64748b', border: '#e2e8f0' },
                MODEL_ONLY: { label: '📊 NO ODDS', bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' },
              }
              const st = TIER_STYLES[tier]
              if (!st) return null
              const tipParts = [
                stats.shrunk_edge_score != null ? `Shrunk Edge Score: ${stats.shrunk_edge_score}%` : null,
                (stats.recent_ou_w + stats.recent_ou_l) > 0 ? `45d O/U (|edge|>=3): ${stats.recent_ou_w}-${stats.recent_ou_l} (${stats.recent_ou_win_rate}%)` : null,
                (stats.ou_w + stats.ou_l) > 0 ? `All-Epoch O/U: ${stats.ou_w}-${stats.ou_l} (${stats.ou_win_rate}%)` : null,
                stats.mae_edge_vs_market != null ? `MAE vs Market: ${stats.mae_edge_vs_market > 0 ? '+' : ''}${stats.mae_edge_vs_market} (Mkt ${stats.market_mae})` : null,
              ].filter(Boolean).join(' | ')

              return (
                <span
                  className="league-stats-info"
                  title={tipParts || undefined}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '2px 7px',
                    background: st.bg,
                    color: st.color,
                    border: `1px solid ${st.border}`,
                    borderRadius: 4,
                    fontSize: 10.5,
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    cursor: 'help'
                  }}
                >
                  <span>{st.label}</span>
                  {recTxt && <span style={{ fontWeight: 700, opacity: 0.9 }}>{recTxt}</span>}
                  {stats.mae_edge_vs_market != null && (
                    <span style={{ fontWeight: 700, borderLeft: `1px solid ${st.border}`, paddingLeft: 5 }}>
                      vs Mkt {stats.mae_edge_vs_market > 0 ? '+' : ''}{stats.mae_edge_vs_market}
                    </span>
                  )}
                </span>
              )
            }

            return (
              <div className="league-stats-info" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {renderTierBadge()}
                {stats.adv && stats.adv.graded_totals > 0
                  ? renderStats('ADV', stats.adv)
                  : (stats.srs && renderStats('SRS', stats.srs))
                }
              </div>
            )
          })()}

        </div>
        
        {isFootball ? (
          <>
            <div className="col-label match-1x2-col" style={{ textAlign: 'center' }}>1X2</div>
            <div className="col-label match-btts-col" style={{ textAlign: 'center' }}>BTTS %</div>
            <div className="col-label match-o25-col compact-hide" style={{ textAlign: 'center', color: '#94a3b8' }}>O2.5</div>
            <div className="col-label match-corners-col compact-hide" style={{ textAlign: 'center' }}>CORNERS</div>
            <div className="col-label match-booking-col compact-hide" style={{ textAlign: 'center' }}>BOOKING</div>
            <div className="col-label match-shots-col compact-hide" style={{ textAlign: 'center', color: '#a78bfa' }}>SHOTS</div>
            <div className="col-label match-sot-col compact-hide" style={{ textAlign: 'center', color: '#818cf8' }}>SoT</div>
          </>
        ) : (
          <>
            <div className="col-label match-12-col" style={{ textAlign: 'center' }}>12</div>
            <div className="col-label match-model-col" style={{ textAlign: 'center' }}>MODEL</div>
            <div className="col-label match-xpts match-xpts-col" style={{ textAlign: 'center' }}>xPTS</div>
          </>
        )}
      </div>

      {/* Match rows */}
      {games.map((g, i) => (
        isFootball 
          ? <MatchRow key={`${g.home_team}-${g.away_team}-${i}`} game={g} />
          : <BasketballRow key={`${g.home_team}-${g.away_team}-${i}`} game={g} leagueHasAdv={leagueHasAdv} teamLeaderboard={teamLeaderboard} leagueStandings={leagueStandings} bIndexMap={bIndexMap} filterMc={filterMc} filterHcpEv={filterHcpEv} filterMcEdge={filterMcEdge} filterFibaEdge={filterFibaEdge} compactMode={compactMode} />
      ))}
    </div>
  )
}

