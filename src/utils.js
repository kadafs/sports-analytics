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

export const FIBA_EDGE_OPTIONS = {
  all_verified: { label: '🎯 All Verified FIBA Bands (+9.5% ROI)', shortLabel: 'All Verified' },
  discord_mc: { label: '📉 Fixed Discordant Under (64.4% · +20.4%)', shortLabel: 'Disc. Under' },
  extreme_15: { label: '🏆 Extreme Edge ≥15 (62.5% · +16.2%)', shortLabel: 'Edge ≥15' },
  high_3p: { label: '☄️ High 3P ≥41% + Edge ≥3 (58.4% · +9.5%)', shortLabel: 'High 3P' },
  tight_dual: { label: '📉 Tight Dual Under ≤-5 / Δ≤4 (57.3% · +6.7%)', shortLabel: 'Tight Dual U' },
  triple_under: { label: '🎯 Triple Under ADV+SRS+MC (56.4% · +5.0%)', shortLabel: 'Triple Under' },
  under: { label: '🔴 Verified FIBA Unders Only', shortLabel: 'FIBA Under' },
  over: { label: '🟢 Verified FIBA Overs Only', shortLabel: 'FIBA Over' },
}

export function isFibaCoreSegment(game) {
  if (!game) return false
  const primary = game?.predictions?.adv || game?.predictions?.srs || game
  const seg = primary?.league_segment || game?.league_segment
  if (seg && seg !== 'WOMEN') return seg === 'FIBA_CORE'
  const c = String(primary?.country || game?.country || '').toUpperCase().trim()
  const l = String(primary?.league || game?.league || '').toUpperCase().trim()
  const h = String(primary?.home_team || game?.home_team || '').toUpperCase().trim()
  const a = String(primary?.away_team || game?.away_team || '').toUpperCase().trim()
  const isWomen = l.includes('WOMEN') || l.includes('(W)') || l.includes('WNBA') || l.includes('FEMENIN') || l.includes('FRAUEN') || l.includes('KOBIET') || h.endsWith(' W') || a.endsWith(' W') || h.endsWith(' (W)') || a.endsWith(' (W)')
  if (isWomen || l.includes('NBA') || l.includes('G LEAGUE') || l.includes('G-LEAGUE') || l.includes('NCAA') || l.includes('COLLEGE')) return false
  if (['CHINA', 'SOUTH KOREA', 'PHILIPPINES', 'TAIWAN'].includes(c) || l.includes('CBA') || l.includes('KBL') || l.includes('PBA')) return false
  return true
}

export function evalFibaEdge(game, mode = 'all') {
  if (!isFibaCoreSegment(game)) return null
  const primary = game?.predictions?.adv || game?.predictions?.srs || game
  const mktRaw = primary?.market_total ?? game?.market_total
  const mtRaw = primary?.model_total ?? game?.model_total
  if (mktRaw == null || mtRaw == null) return null
  const mkt = Number(mktRaw)
  const mt = Number(mtRaw)
  if (!Number.isFinite(mkt) || !Number.isFinite(mt) || mkt <= 40 || mkt === 145.5 || mkt === 230.0) {
    return null
  }

  const edge = Math.round((mt - mkt) * 10) / 10
  const advTot = primary?.adv_total != null ? Number(primary.adv_total) : (game?.adv_total != null ? Number(game.adv_total) : null)
  const srsTot = primary?.srs_total != null ? Number(primary.srs_total) : (game?.srs_total != null ? Number(game.srs_total) : null)

  let advEdge = primary?.adv_edge != null ? Number(primary.adv_edge) : (game?.adv_edge != null ? Number(game.adv_edge) : null)
  let srsEdge = primary?.srs_edge != null ? Number(primary.srs_edge) : (game?.srs_edge != null ? Number(game.srs_edge) : null)
  if (advEdge == null && advTot != null) advEdge = Math.round((advTot - mkt) * 10) / 10
  if (srsEdge == null && srsTot != null) srsEdge = Math.round((srsTot - mkt) * 10) / 10

  let div = primary?.model_divergence != null ? Number(primary.model_divergence) : (game?.model_divergence != null ? Number(game.model_divergence) : null)
  if (div == null && advTot != null && srsTot != null) {
    div = Math.round(Math.abs(advTot - srsTot) * 10) / 10
  }

  let agr = primary?.model_agreement || game?.model_agreement || null
  if (!agr && advEdge != null && srsEdge != null) {
    if (advEdge < 0 && srsEdge < 0) agr = 'CONFIRMED_UNDER'
    else if (advEdge > 0 && srsEdge > 0) agr = 'CONFIRMED_OVER'
    else if ((advEdge > 0 && srsEdge < 0) || (advEdge < 0 && srsEdge > 0)) agr = 'DISCORDANT'
  }

  const mc = primary?.mc_sim || game?.mc_sim || null
  const mcTot = mc?.mc_total != null ? Number(mc.mc_total) : null
  const tp3 = mc?.inputs?.bindex_3p_rate != null ? Number(mc.inputs.bindex_3p_rate) : null

  const make = (ruleKey, signal, tier, wr, tag, trigger, triggerLabel) => ({
    ruleKey,
    signal,
    tier,
    recommendation: `BET FULL-TIME ${signal}`,
    win_rate: wr,
    tag,
    trigger,
    trigger_label: triggerLabel,
    segment: 'FIBA_CORE',
    segment_label: primary?.league_segment_label || 'FIBA Core (40m)',
    buffer_tier: primary?.buffer_tier || '[UNTRACKED]',
    confidence_band: (primary?.confidence_score_band || '').trim(),
    model_agreement: agr,
    model_divergence: div,
  })

  const hits = []
  if (agr === 'DISCORDANT' && advEdge != null && advEdge < 0 && (srsEdge == null || srsEdge > 0) && mcTot != null && mcTot < mkt) {
    hits.push(make('discord_mc', 'UNDER', 'ULTRA', '64.4% WR (+20.4% ROI)', '📉 Fixed Discordant Under', 'FIBA_DISCORDANT_MC_UNDER', 'ADV & MC Under vs Lagged SRS Over'))
  }
  if (Math.abs(edge) >= 15.0 && edge !== 0) {
    const sig = edge > 0 ? 'OVER' : 'UNDER'
    hits.push(make('extreme_15', sig, 'ULTRA', '62.5% WR (+16.2% ROI)', `🏆 Extreme Edge ${sig}`, 'FIBA_EXTREME_EDGE_15', 'Extreme |Model - Market| >= 15.0 pts'))
  }
  if (advEdge != null && srsEdge != null && ((advEdge + srsEdge) / 2.0) <= -5.0 && div != null && div <= 4.0) {
    hits.push(make('tight_dual', 'UNDER', 'ELITE', '57.3% WR (+6.7% ROI)', '📉 Tight Dual Under', 'FIBA_TIGHT_DUAL_UNDER', 'Tight Dual Agreement Under (Avg <= -5, Gap <= 4)'))
  }
  if (agr === 'CONFIRMED_UNDER' && advEdge != null && srsEdge != null && Math.max(advEdge, srsEdge) <= -2.0 && mcTot != null && (mcTot - mkt) <= -3.0) {
    hits.push(make('triple_under', 'UNDER', 'ELITE', '56.4% WR (+5.0% ROI)', '🎯 Triple Under', 'FIBA_TRIPLE_UNDER', 'Triple Consensus Under (ADV + SRS + MC)'))
  }
  if (tp3 != null && tp3 >= 41.0 && Math.abs(edge) >= 3.0 && edge !== 0) {
    const sig = edge > 0 ? 'OVER' : 'UNDER'
    hits.push(make('high_3p', sig, 'ELITE', '58.4% WR (+9.5% ROI)', `☄️ High 3P ${sig}`, 'FIBA_HIGH_3P_EDGE', 'High 3P-Rate (>=41%) + Model Edge (>=3 pts)'))
  }

  if (hits.length === 0) return null
  if (mode === 'all' || mode === 'all_verified') return hits[0]
  if (mode === 'over' || mode === 'under') {
    return hits.find(h => h.signal === mode.toUpperCase()) || null
  }
  return hits.find(h => h.ruleKey === mode) || null
}

export function evalHandicapEv(game) {
  const hev = game?.handicap_ev || game?.predictions?.adv?.handicap_ev || game?.predictions?.srs?.handicap_ev
  if (!hev || hev.consensus_warning) return { match: false, bestPlay: null, hev: hev || null }

  const homeTeam = game?.home_team || game?.predictions?.adv?.home_team || game?.predictions?.srs?.home_team || 'Home'
  const awayTeam = game?.away_team || game?.predictions?.adv?.away_team || game?.predictions?.srs?.away_team || 'Away'
  const offers = Array.isArray(hev.offers) ? hev.offers : []
  const cands = []

  for (const o of offers) {
    if (Number(o?.book_count ?? 0) < 4) continue
    const ln = Number(o.line)
    if (!Number.isFinite(ln)) continue
    const isAlt = o.is_main === false || (hev.main_spread != null && Math.abs(ln - Number(hev.main_spread)) >= 1.0)
    const sides = [
      ['HOME', homeTeam, ln, o.home_odd, o.home_book, o.home_prob_mkt, o.home_ev_mkt, o.home_prob_ind, o.home_ev_ind, o.pin_home_odd, o.median_home_odd, o.home_stale_filtered],
      ['AWAY', awayTeam, Number((-ln).toFixed(1)), o.away_odd, o.away_book, o.away_prob_mkt, o.away_ev_mkt, o.away_prob_ind, o.away_ev_ind, o.pin_away_odd, o.median_away_odd, o.away_stale_filtered],
    ]
    for (const [side, team, settleLn, oddRaw, book, pm, emRaw, pi, ei, pinO, medO, staleF] of sides) {
      if (oddRaw == null || emRaw == null) continue
      const odd = Number(oddRaw)
      const em = Number(emRaw)
      if (!Number.isFinite(odd) || !Number.isFinite(em)) continue
      if (odd < 1.45 || odd > 3.50) continue
      const refO = pinO != null ? Number(pinO) : (medO != null ? Number(medO) : null)
      if (refO != null && Number.isFinite(refO) && odd > refO * 1.10) continue
      if (medO != null && Number.isFinite(Number(medO)) && odd > Number(medO) * 1.12) continue
      if (em < 4.0 || em >= 8.0) continue

      const signedLine = settleLn > 0 ? `+${settleLn.toFixed(1)}` : settleLn.toFixed(1)
      cands.push({
        side,
        team,
        label: `${team} ${signedLine}`,
        home_ref_line: ln,
        settle_line: settleLn,
        is_alt: isAlt,
        odd: Number(odd.toFixed(2)),
        book,
        book_count: Number(o.book_count),
        pin_odd: pinO != null ? Number(Number(pinO).toFixed(2)) : null,
        median_odd: medO != null ? Number(Number(medO).toFixed(2)) : null,
        stale_filtered_alt: Boolean(staleF),
        prob_mkt_pct: pm,
        ev_mkt_pct: Number(em.toFixed(1)),
        prob_ind_pct: pi,
        ev_ind_pct: ei != null ? Number(Number(ei).toFixed(1)) : null,
        ev_pct: Number(em.toFixed(1)),
        tag: 'SWEET_SPOT',
      })
    }
  }

  if (cands.length > 0) {
    cands.sort((a, b) => b.ev_mkt_pct - a.ev_mkt_pct)
    return { match: true, bestPlay: cands[0], hev }
  }

  const bp = hev.best_play
  if (bp && bp.tag === 'SWEET_SPOT' && bp.ev_pct != null && Number(bp.ev_pct) >= 4.0 && Number(bp.ev_pct) < 8.0) {
    return { match: true, bestPlay: bp, hev }
  }
  return { match: false, bestPlay: null, hev }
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
