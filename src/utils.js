const FLAG_MAP = {
  England: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', France: '🇫🇷', Germany: '🇩🇪', Spain: '🇪🇸', Italy: '🇮🇹',
  Netherlands: '🇳🇱', Portugal: '🇵🇹', Brazil: '🇧🇷', Argentina: '🇦🇷',
  USA: '🇺🇸', Australia: '🇦🇺', Japan: '🇯🇵', China: '🇨🇳', Korea: '🇰🇷',
  Mexico: '🇲🇽', Colombia: '🇨🇴', Chile: '🇨🇱', Uruguay: '🇺🇾',
  Belgium: '🇧🇪', Turkey: '🇹🇷', Greece: '🇬🇷', Poland: '🇵🇱',
  Russia: '🇷🇺', Ukraine: '🇺🇦', Scotland: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', Ireland: '🇮🇪',
  Sweden: '🇸🇪', Norway: '🇳🇴', Denmark: '🇩🇰', Switzerland: '🇨🇭',
  Austria: '🇦🇹', Romania: '🇷🇴', Serbia: '🇷🇸', Croatia: '🇭🇷',
  'Czech-Republic': '🇨🇿', Hungary: '🇭🇺', Slovakia: '🇸🇰', Bulgaria: '🇧🇬',
  Israel: '🇮🇱', Kazakhstan: '🇰🇿', Armenia: '🇦🇲', Georgia: '🇬🇪',
  Jamaica: '🇯🇲', Rwanda: '🇷🇼', Oman: '🇴🇲', Kuwait: '🇰🇼', Syria: '🇸🇾',
  'United-Arab-Emirates': '🇦🇪', Myanmar: '🇲🇲', India: '🇮🇳',
  World: '🌐',
}

export function flagFor(country) {
  return FLAG_MAP[country] ?? '🌐'
}

export function normBIndexTeam(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export function canonicalBIndexLid(lid) {
  const n = Number(lid)
  if (n >= 11600 && n <= 11699) return '116'
  if (n >= 42300 && n <= 42399) return '423'
  return lid != null ? String(lid) : ''
}

export function buildBIndexMap(teams = []) {
  const exact = new Map()
  const byLid = new Map()
  for (const t of teams) {
    const lid = canonicalBIndexLid(t.league_id)
    const nk = normBIndexTeam(t.team)
    if (!lid || !nk) continue
    exact.set(`${lid}::${nk}`, t)
    if (!byLid.has(lid)) byLid.set(lid, [])
    byLid.get(lid).push({ nk, team: t })
  }
  return { exact, byLid }
}

export function lookupBIndexTeam(index, leagueId, teamName) {
  if (!index || !teamName) return null
  const exact = index.exact || (index instanceof Map ? index : null)
  const lid = canonicalBIndexLid(leagueId)
  const nk = normBIndexTeam(teamName)
  if (!lid || !nk) return null
  if (exact && exact.has(`${lid}::${nk}`)) return exact.get(`${lid}::${nk}`)
  const list = index.byLid?.get(lid)
  if (!list || nk.length < 4) return null
  const hits = list.filter(({ nk: k }) => k.length >= 4 && (k.includes(nk) || nk.includes(k)))
  return hits.length === 1 ? hits[0].team : null
}

export function inferBIndexPool(th, ta) {
  const pool = th?.pool || ta?.pool
  if (pool) return pool
  const lid = canonicalBIndexLid(th?.league_id ?? ta?.league_id)
  if (lid === '116' || lid === '423') return 'NCAA_D1'
  if (lid === '9116' || lid === '9423') return 'NCAA_D2'
  if (lid === '12') return 'NBA'
  return 'FIBA'
}

export function evalPoolOverDriver(th, ta = th) {
  if (!th || !ta) return null
  if ((th.games || 0) < 5 || (ta.games || 0) < 5) return null
  const pool = inferBIndexPool(th, ta)

  if (pool === 'NCAA_D1') {
    if (th.opp_tov_pct == null || ta.opp_tov_pct == null) return null
    const avg = (Number(th.opp_tov_pct) + Number(ta.opp_tov_pct)) / 2
    return { match: avg <= 14.7, pool, metric: 'opp_tov_pct', avg }
  }
  if (pool === 'NCAA_D2') {
    if (th.adj_t == null || ta.adj_t == null) return null
    const avg = (Number(th.adj_t) + Number(ta.adj_t)) / 2
    return { match: avg >= 72.0, pool, metric: 'adj_t', avg }
  }
  if (pool === 'NBA') {
    if (th.opp_tov_pct == null || ta.opp_tov_pct == null) return null
    const avg = (Number(th.opp_tov_pct) + Number(ta.opp_tov_pct)) / 2
    return { match: avg >= 14.0, pool, metric: 'opp_tov_pct', avg }
  }
  // FIBA Core: Low Own TOV% (<= 14.3%)
  if (th.tov_pct == null || ta.tov_pct == null) return null
  const avg = (Number(th.tov_pct) + Number(ta.tov_pct)) / 2
  return { match: avg <= 14.3, pool, metric: 'tov_pct', avg }
}

export function evalOvrLowTov(th, ta = th, minOvr = 60) {
  if (!th || !ta) return null
  if ((th.games || 0) < 5 || (ta.games || 0) < 5) return null
  if (th.over_score == null || ta.over_score == null) return null
  const driver = evalPoolOverDriver(th, ta)
  if (!driver) return null
  const homeOvr = Number(th.over_score)
  const awayOvr = Number(ta.over_score)
  return {
    match: homeOvr >= minOvr && awayOvr >= minOvr && driver.match,
    pool: driver.pool,
    metric: driver.metric,
    avg: driver.avg,
    avgTov: driver.avg,
    homeOvr,
    awayOvr,
  }
}

export function evalBothOvr70(th, ta = th) {
  if (!th || !ta) return null
  if ((th.games || 0) < 5 || (ta.games || 0) < 5) return null
  if (th.over_score == null || ta.over_score == null) return null
  const homeOvr = Number(th.over_score)
  const awayOvr = Number(ta.over_score)
  return {
    match: homeOvr >= 70 && awayOvr >= 70,
    homeOvr,
    awayOvr,
  }
}

export function evalLowTovOnly(th, ta = th) {
  return evalPoolOverDriver(th, ta)
}

export function evalOverPreset(th, ta, preset) {
  if (preset === 'ovr_low_tov') return evalOvrLowTov(th, ta, 60)
  if (preset === 'ovr70_low_tov') return evalOvrLowTov(th, ta, 70)
  if (preset === 'both_ovr_70') return evalBothOvr70(th, ta)
  if (preset === 'low_tov') return evalLowTovOnly(th, ta)
  return null
}

export function evalBothUnd(th, ta, minScore = 60) {
  if (!th || !ta) return null
  if ((th.games || 0) < 5 || (ta.games || 0) < 5) return null
  if (th.under_score == null || ta.under_score == null) return null
  const homeUnd = Number(th.under_score)
  const awayUnd = Number(ta.under_score)
  return {
    match: homeUnd >= minScore && awayUnd >= minScore,
    homeUnd,
    awayUnd,
  }
}

export const MC_BAND_OPTIONS = {
  ge_70: { lo: 70, hi: 100, includeBothHalves: true, label: '🎯 MC ≥ 70%: ON', color: '#065f46', bg: '#d1fae5', border: '#10b981' },
}

export function evalMcBand(mc, homeTeam = 'Home', awayTeam = 'Away', preset = 'all') {
  const cfg = MC_BAND_OPTIONS[preset]
  if (!cfg || !mc) return { match: false, hits: [], cfg: null }
  const { lo, hi, includeBothHalves } = cfg
  const hits = []

  const ht = mc.ht_ft_double
  if (ht) {
    const pHtH = Number(ht.home_ht_ft_pct ?? 0)
    const pHtA = Number(ht.away_ht_ft_pct ?? 0)
    const pHt = Math.max(pHtH, pHtA)
    if (pHt >= lo && pHt <= hi) {
      const team = pHtH >= pHtA ? homeTeam : awayTeam
      hits.push({ key: 'htft', text: `🔒 ${team} HT/FT ${pHt}%`, prob: pHt })
    }
  }

  if (includeBothHalves && mc.win_both_halves) {
    const wb = mc.win_both_halves
    const pWbH = Number(wb.home_pct ?? 0)
    const pWbA = Number(wb.away_pct ?? 0)
    const pWb = Math.max(pWbH, pWbA)
    if (pWb >= lo && pWb <= hi) {
      const team = pWbH >= pWbA ? homeTeam : awayTeam
      hits.push({ key: 'halves', text: `⚖️ ${team} 2/2 Halves ${pWb}%`, prob: pWb })
    }
  }

  return { match: hits.length > 0, hits, cfg }
}

export function evalHandicapEv(game, minEvPct = 4) {
  const hev = game?.handicap_ev || game?.predictions?.adv?.handicap_ev || game?.predictions?.srs?.handicap_ev
  const bp = hev?.best_play
  if (!bp || bp.ev_pct == null) return { match: false, bestPlay: null, hev: hev || null }
  const isUnderdog = bp.settle_line == null || Number(bp.settle_line) > 0
  const isAllowedTag = bp.tag === 'CONVERGENT' || bp.tag === 'ALT_TAIL'
  const isPlayable = isUnderdog && isAllowedTag && Number(bp.ev_pct) >= minEvPct
  return { match: Boolean(isPlayable), bestPlay: isPlayable ? bp : null, hev }
}

export function evalMcTotalEdge(game, mode = 'all') {
  const primary = game?.mc_sim ? game : (game?.predictions?.adv || game?.predictions?.srs || game)
  const mc = primary?.mc_sim || game?.mc_sim
  const mktRaw = primary?.market_total ?? game?.market_total
  const mdlRaw = primary?.model_total ?? game?.model_total
  if (!mc || mc.mc_total == null || mktRaw == null) {
    return { match: mode === 'all', mcTot: null, mkt: null, diff: null, absDiff: null }
  }
  const mkt = Number(mktRaw)
  const mcTot = Number(mc.mc_total)
  if (!Number.isFinite(mkt) || !Number.isFinite(mcTot) || mkt <= 40) {
    return { match: mode === 'all', mcTot: null, mkt: null, diff: null, absDiff: null }
  }
  const diff = Math.round((mcTot - mkt) * 10) / 10
  const absDiff = Math.abs(diff)
  const mdl = mdlRaw != null ? Number(mdlRaw) : null

  let match = true
  if (mode === 'gt_12') match = absDiff > 12.0
  else if (mode === 'ge_5') match = absDiff >= 5.0
  else if (mode === 'gt_3') match = absDiff > 3.0
  else if (mode === 'band_5_8') match = absDiff > 5.0 && absDiff <= 8.0
  else if (mode === 'band_3_5') match = absDiff > 3.0 && absDiff <= 5.0
  else if (mode === 'band_8_12') match = absDiff > 8.0 && absDiff <= 12.0
  else if (mode === 'close_3') match = absDiff <= 3.0
  else if (mode === 'over') match = diff > 0
  else if (mode === 'under') match = diff < 0
  else if (mode === 'same_side') match = mdl != null && Number.isFinite(mdl) && diff !== 0 && ((mdl - mkt) * diff > 0)

  return {
    match,
    mcTot,
    mkt,
    diff,
    absDiff,
    side: diff > 0 ? 'OVER' : (diff < 0 ? 'UNDER' : 'EVEN'),
    ovPct: mc.market_over_pct ?? null,
    unPct: mc.market_under_pct ?? null,
    anchor: mc.inputs?.anchor_source ?? null,
  }
}
