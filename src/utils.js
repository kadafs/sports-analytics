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

export function getValidBasketballMarket(rawMkt) {
  if (rawMkt == null || rawMkt === '' || rawMkt === 0 || rawMkt === 145.5 || rawMkt === 230.0) return null
  const n = Number(rawMkt)
  return (Number.isFinite(n) && n > 40) ? n : null
}

function inferPoolSegment(th, ta) {
  const pool = inferBIndexPool(th, ta)
  if (pool === 'NBA') return 'NBA_MEN'
  if (pool === 'NCAA_D1' || pool === 'NCAA_D2') return 'NCAA_MEN'
  return 'FIBA_CORE'
}

function checkOverExclusions(th, ta, opts = {}) {
  if (!th || !ta) return { ok: false, reason: 'MISSING_TEAMS' }
  if ((th.games || 0) < 5 || (ta.games || 0) < 5) return { ok: false, reason: 'LOW_BINDEX_GAMES' }
  if (th.over_score == null || ta.over_score == null) return { ok: false, reason: 'NO_OVER_SCORE' }

  const seg = opts.segment || inferPoolSegment(th, ta)
  if (seg === 'NCAA_MEN') return { ok: false, reason: 'NCAA_MEN', seg }

  const resolvedTier = opts.leagueTier || th.league_tier || ta.league_tier || null
  if (resolvedTier === 'TIER_F') return { ok: false, reason: 'TIER_F', seg }
  if (opts.earlySeasonFlag) return { ok: false, reason: 'EARLY_SEASON', seg }
  if (opts.gradedMin != null && opts.gradedMin < 3) return { ok: false, reason: 'SHALLOW_SEASON', seg }

  const mkt = getValidBasketballMarket(opts.marketTotal)
  if (mkt != null && mkt < 155) return { ok: false, reason: 'MKT_LT_155', seg, mkt }

  return { ok: true, seg, mkt }
}

export function evalOvrLowTov(th, ta = th, minOvr = 60, opts = {}) {
  const base = checkOverExclusions(th, ta, opts)
  const homeOvr = th?.over_score != null ? Number(th.over_score) : null
  const awayOvr = ta?.over_score != null ? Number(ta.over_score) : null
  if (!base.ok) return base.reason === 'MISSING_TEAMS' || base.reason === 'LOW_BINDEX_GAMES' || base.reason === 'NO_OVER_SCORE' ? null : { match: false, excludedReason: base.reason, homeOvr, awayOvr }

  const driver = evalPoolOverDriver(th, ta)
  if (!driver) return null
  return {
    match: homeOvr >= minOvr && awayOvr >= minOvr && driver.match,
    pool: driver.pool,
    metric: driver.metric,
    avg: driver.avg,
    avgTov: driver.avg,
    homeOvr,
    awayOvr,
    mkt: base.mkt,
  }
}

export function evalBothOvr70(th, ta = th, opts = {}) {
  const base = checkOverExclusions(th, ta, opts)
  const homeOvr = th?.over_score != null ? Number(th.over_score) : null
  const awayOvr = ta?.over_score != null ? Number(ta.over_score) : null
  if (!base.ok) return base.reason === 'MISSING_TEAMS' || base.reason === 'LOW_BINDEX_GAMES' || base.reason === 'NO_OVER_SCORE' ? null : { match: false, excludedReason: base.reason, homeOvr, awayOvr }

  const driver = evalPoolOverDriver(th, ta)
  const hasDriver = Boolean(driver?.match)
  if (base.seg === 'FIBA_CORE' && !hasDriver) {
    const mdl = opts.modelTotal != null ? Number(opts.modelTotal) : null
    const edge = (base.mkt != null && mdl != null && Number.isFinite(mdl)) ? (mdl - base.mkt) : null
    if (edge == null || edge >= 0) {
      return { match: false, excludedReason: 'FIBA_NO_DRIVER', homeOvr, awayOvr, mkt: base.mkt }
    }
  }
  return {
    match: homeOvr >= 70 && awayOvr >= 70,
    hasDriver,
    homeOvr,
    awayOvr,
    mkt: base.mkt,
  }
}

export function evalLowTovOnly(th, ta = th) {
  return evalPoolOverDriver(th, ta)
}

export function evalOverPreset(th, ta, preset, opts = {}) {
  if (preset === 'ovr_low_tov') return evalOvrLowTov(th, ta, 60, opts)
  if (preset === 'ovr70_low_tov') return evalOvrLowTov(th, ta, 70, opts)
  if (preset === 'both_ovr_70') return evalBothOvr70(th, ta, opts)
  return null
}

export function evalBothUnd(th, ta, minScore = 60, opts = {}) {
  if (!th || !ta) return null
  if ((th.games || 0) < 5 || (ta.games || 0) < 5) return null
  if (th.under_score == null || ta.under_score == null) return null
  const homeUnd = Number(th.under_score)
  const awayUnd = Number(ta.under_score)
  const minUnd = Math.min(homeUnd, awayUnd)

  const seg = opts?.segment || inferPoolSegment(th, ta)
  if (seg === 'NCAA_MEN' || seg === 'NBA_MEN') {
    return { match: false, excludedReason: seg, homeUnd, awayUnd, minUnd }
  }
  const resolvedTier = opts?.leagueTier || th.league_tier || ta.league_tier || null
  if (resolvedTier === 'TIER_S') {
    return { match: false, excludedReason: 'TIER_S', homeUnd, awayUnd, minUnd }
  }
  const mkt = getValidBasketballMarket(opts?.marketTotal)
  if (mkt != null && minUnd < 73 && mkt < 150) {
    return { match: false, excludedReason: 'LOW_UND_LOW_MKT', homeUnd, awayUnd, minUnd, mkt }
  }
  return {
    match: minUnd >= minScore,
    homeUnd,
    awayUnd,
    minUnd,
    mkt,
  }
}

export const MC_BAND_OPTIONS = {
  ge_70: { lo: 70, htftLo: 75, hi: 100, includeBothHalves: true, label: '🎯 MC ≥ 70%: ON', color: '#065f46', bg: '#d1fae5', border: '#10b981' },
}

export function isNcaaD1MenSegment(game) {
  if (!game) return false
  if (getBasketballSegment(game) !== 'NCAA_MEN') return false
  const primary = game?.predictions?.adv || game?.predictions?.srs || game
  const lg = String(primary?.league || game?.league || '').toUpperCase()
  const gid = String(primary?.game_id || game?.game_id || '')
  const lidRaw = primary?.league_id ?? game?.league_id
  const lid = (lidRaw != null && lidRaw !== '') ? Number(lidRaw) : null
  if (lg.includes('DIVISION II') || lg.includes('D2') || lg.includes('DIVISION III')) return false
  if (gid.startsWith('ncaa_d2_') || lid === 9116 || lid === 9423) return false
  return gid.startsWith('ncaa_d1_') || (lid != null && (lid === 116 || (lid >= 11600 && lid <= 11699))) || lg.includes('NCAA')
}

export function getMcHtFtFloor(opts = {}, cfg = MC_BAND_OPTIONS.ge_70) {
  const defaultLo = cfg?.htftLo ?? cfg?.lo ?? 75
  const game = opts?.game || opts
  const seg = opts?.segment || (game ? getBasketballSegment(game) : null)
  if (seg === 'WOMEN') return 70
  if (seg === 'NCAA_MEN' && isNcaaD1MenSegment(game)) return 70
  return defaultLo
}

export function evalMcBand(mc, homeTeam = 'Home', awayTeam = 'Away', preset = 'all', opts = {}) {
  const cfg = MC_BAND_OPTIONS[preset]
  if (!cfg || !mc) return { match: false, hits: [], cfg: null }
  if (opts?.earlySeasonFlag || opts?.leagueTier === 'TIER_F') {
    return { match: false, hits: [], cfg: null, excludedReason: opts?.earlySeasonFlag ? 'EARLY_SEASON' : 'TIER_F' }
  }
  const { lo, hi, includeBothHalves } = cfg
  const htftLo = getMcHtFtFloor(opts, cfg)
  const hits = []

  const ht = mc.ht_ft_double
  if (ht) {
    const pHtH = Number(ht.home_ht_ft_pct ?? 0)
    const pHtA = Number(ht.away_ht_ft_pct ?? 0)
    const pHt = Math.max(pHtH, pHtA)
    if (pHt >= htftLo && pHt <= hi) {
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
  all_verified: { label: '🎯 All Verified FIBA', statKey: 'fiba_all_verified', fallbackWr: 70.5, fallbackRoi: 31.6, shortLabel: 'All Verified' },
  discord_mc: { label: '📉 Fixed Discordant Under', statKey: 'fiba_discord_mc', fallbackWr: 70.8, fallbackRoi: 32.4, shortLabel: 'Disc. Under' },
  extreme_15: { label: '🏆 Extreme Edge ≥15', statKey: 'fiba_extreme_15', fallbackWr: 70.2, fallbackRoi: 30.9, shortLabel: 'Edge ≥15' },
  under: { label: '🔴 Verified FIBA Under', statKey: 'fiba_under', fallbackWr: 75.9, fallbackRoi: 41.8, shortLabel: 'FIBA Under' },
}

export function getBasketballSegment(game) {
  if (!game) return 'FIBA_CORE'
  const primary = game?.predictions?.adv || game?.predictions?.srs || game
  const seg = primary?.league_segment || game?.league_segment
  if (seg && seg !== 'WOMEN') return seg
  const c = String(primary?.country || game?.country || '').toUpperCase().trim()
  const l = String(primary?.league || game?.league || '').toUpperCase().trim()
  const h = String(primary?.home_team || game?.home_team || '').toUpperCase().trim()
  const a = String(primary?.away_team || game?.away_team || '').toUpperCase().trim()
  const isWomen = l.includes('WOMEN') || l.includes('(W)') || l.includes('WNBA') || l.includes('FEMENIN') || l.includes('FRAUEN') || l.includes('KOBIET') || h.endsWith(' W') || a.endsWith(' W') || h.endsWith(' (W)') || a.endsWith(' (W)')
  if (isWomen) return 'WOMEN'
  if (l.includes('G LEAGUE') || l.includes('G-LEAGUE')) return 'NBA_GLEAGUE'
  if (l.includes('NBA')) return 'NBA_MEN'
  if (l.includes('NCAA') || l.includes('COLLEGE')) return 'NCAA_MEN'
  if (['CHINA', 'SOUTH KOREA', 'PHILIPPINES', 'TAIWAN'].includes(c) || l.includes('CBA') || l.includes('KBL') || l.includes('PBA')) return 'ASIA'
  return 'FIBA_CORE'
}

export function isFibaCoreSegment(game) {
  if (!game) return false
  return getBasketballSegment(game) === 'FIBA_CORE'
}

export function evalFibaEdge(game, mode = 'all', opts = {}) {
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

  const lt = opts?.leagueTier || primary?.league_tier || game?.league_tier || null
  const ghRaw = opts?.gradedH ?? primary?.graded_h ?? game?.graded_h
  const gaRaw = opts?.gradedA ?? primary?.graded_a ?? game?.graded_a
  const minGraded = (ghRaw != null && gaRaw != null) ? Math.min(Number(ghRaw), Number(gaRaw)) : 0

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
  const mcDiff = mcTot != null ? (mcTot - mkt) : null
  if (
    agr === 'DISCORDANT' &&
    advEdge != null && advEdge < 0 &&
    (srsEdge == null || srsEdge > 0) &&
    mcDiff != null && mcDiff > -4.0 && mcDiff < 0.0 &&
    lt !== 'TIER_S' && lt !== 'TIER_F'
  ) {
    hits.push(make('discord_mc', 'UNDER', 'ULTRA', '70.8% WR (+32.4% ROI)', '📉 Fixed Discordant Under', 'FIBA_DISCORDANT_MC_UNDER', 'ADV & MC Under (-4 < MC-Mkt < 0) vs Lagged SRS Over | Excl Tier S/F'))
  }
  if (
    Math.abs(edge) >= 15.0 && edge !== 0 &&
    lt !== 'TIER_F' &&
    !(mkt >= 145.0 && mkt < 155.0) &&
    minGraded >= 3 &&
    agr !== 'CONFIRMED_OVER' &&
    (div == null || div <= 4.0)
  ) {
    const sig = edge > 0 ? 'OVER' : 'UNDER'
    hits.push(make('extreme_15', sig, 'ULTRA', '69.7% WR (70.2% RO, +30.9% ROI)', `🏆 Extreme Edge ${sig}`, 'FIBA_EXTREME_EDGE_15', 'Extreme |Model - Market| >= 15.0 pts | Excl Tier F / 145-155 / Shallow / Conf Over / Div>4'))
  }

  if (hits.length === 0) return null
  if (mode === 'all' || mode === 'all_verified') return hits[0]
  if (mode === 'under') {
    return hits.find(h => h.signal === 'UNDER') || null
  }
  return hits.find(h => h.ruleKey === mode) || null
}

export function evalHandicapEv(game) {
  const hev = game?.handicap_ev || game?.predictions?.adv?.handicap_ev || game?.predictions?.srs?.handicap_ev
  if (!hev || hev.consensus_warning) return { match: false, bestPlay: null, hev: hev || null }
  if (getBasketballSegment(game) === 'NCAA_MEN') return { match: false, bestPlay: null, hev }

  const homeTeam = game?.home_team || game?.predictions?.adv?.home_team || game?.predictions?.srs?.home_team || 'Home'
  const awayTeam = game?.away_team || game?.predictions?.adv?.away_team || game?.predictions?.srs?.away_team || 'Away'
  const mainSpread = hev.main_spread != null ? Number(hev.main_spread) : null
  const offers = Array.isArray(hev.offers) ? hev.offers : []
  const cands = []

  for (const o of offers) {
    if (Number(o?.book_count ?? 0) < 4) continue
    const ln = Number(o.line)
    if (!Number.isFinite(ln)) continue
    const altDist = mainSpread != null ? Math.abs(ln - mainSpread) : 0
    if (altDist >= 1.0 && altDist <= 2.5) continue
    const isAlt = mainSpread != null ? altDist >= 1.0 : (o.is_main === false)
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
      if (em < 4.0 || em >= 7.0) continue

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

  if (offers.length === 0) {
    const bp = hev.best_play
    const bpDist = (mainSpread != null && bp?.home_ref_line != null) ? Math.abs(Number(bp.home_ref_line) - mainSpread) : 0
    if (bp && bp.tag === 'SWEET_SPOT' && bp.ev_pct != null && Number(bp.ev_pct) >= 4.0 && Number(bp.ev_pct) < 7.0 && !(bpDist >= 1.0 && bpDist <= 2.5)) {
      return { match: true, bestPlay: bp, hev }
    }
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

  const early = Boolean(primary?.early_season_flag ?? game?.early_season_flag)
  let div = primary?.model_divergence != null
    ? Number(primary.model_divergence)
    : (game?.model_divergence != null ? Number(game.model_divergence) : null)
  if (div == null) {
    const advT = primary?.adv_total != null ? Number(primary.adv_total) : (game?.adv_total != null ? Number(game.adv_total) : null)
    const srsT = primary?.srs_total != null ? Number(primary.srs_total) : (game?.srs_total != null ? Number(game.srs_total) : null)
    if (advT != null && srsT != null && Number.isFinite(advT) && Number.isFinite(srsT)) {
      div = Math.round(Math.abs(advT - srsT) * 10) / 10
    }
  }

  let match = true
  if (mode === 'gt_12') match = absDiff > 12.0 && !early && (div == null || div <= 4.0)
  else if (mode === 'close_3') match = absDiff <= 3.0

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

export function getFilterWinStat(signalStats, key) {
  return signalStats?.filter_win_rates?.filters?.[key] || null
}

export function formatFilterOptionLabel(baseLabel, signalStats, key, opts = {}) {
  const { showRoi = true, fallbackWr = null, fallbackRoi = null, wrSuffix = '' } = opts
  const st = getFilterWinStat(signalStats, key)
  const wr = st?.display_wr != null ? Number(st.display_wr) : fallbackWr
  const roi = st?.display_roi != null ? Number(st.display_roi) : fallbackRoi
  if (wr == null || !Number.isFinite(wr)) return baseLabel
  const wrPart = `${wr.toFixed(1)}%${wrSuffix}`
  if (showRoi && roi != null && Number.isFinite(roi)) {
    const sign = roi >= 0 ? '+' : ''
    return `${baseLabel} (${wrPart} · ${sign}${roi.toFixed(1)}%)`
  }
  return `${baseLabel} (${wrPart})`
}

export function formatFilterTooltip(baseDesc, signalStats, key) {
  const st = getFilterWinStat(signalStats, key)
  if (!st) return baseDesc
  const parts = []
  if (st.ro && st.ro.total > 0) {
    const rSign = st.ro.roi >= 0 ? '+' : ''
    parts.push(`RO: ${st.ro.wins}-${st.ro.losses} (${st.ro.wr.toFixed(1)}%, ${rSign}${st.ro.roi.toFixed(1)}% ROI)`)
  }
  if (st.all && st.all.total > 0) {
    parts.push(`ALL: ${st.all.wins}-${st.all.losses} (${st.all.wr.toFixed(1)}%)`)
  }
  if (st.fiba_ro && st.fiba_ro.total > 0) {
    parts.push(`FIBA RO: ${st.fiba_ro.wins}-${st.fiba_ro.losses} (${st.fiba_ro.wr.toFixed(1)}%)`)
  }
  const updated = signalStats?.filter_win_rates?.updated_at?.slice(0, 16)?.replace('T', ' ')
  return `${baseDesc}\nAuto-Updated Stats: ${parts.join(' | ')}${updated ? ` · ${updated}` : ''}`
}
