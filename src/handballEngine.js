/**
 * Client-side Team Handball Analytic Student-t & 2-Half Correlation Calculator.
 * Mirrors ncaa-api/handball/model_mc_handball.py so the web UI computes
 * 3-Way Reg, DNB Fair ML, Double Chance, FT Totals O/U, 1H Totals O/U,
 * Individual Team Totals, FT/1H Handicaps, HT/FT Double, and EV/Kelly edges live.
 */

import {
  parseOddsToDecimal,
  decimalToAmerican,
  calcEvAndKelly,
  lookupOuProb,
  lookupHcpProb,
  pickBalancedOu,
  pickBalancedHcp,
  pickTeamTotalDisplay,
} from './dartsEngine.js'

export { parseOddsToDecimal, decimalToAmerican, lookupOuProb, lookupHcpProb, pickBalancedOu, pickBalancedHcp, pickTeamTotalDisplay }

export const FT_TOTAL_LINES = [
  '49.5', '51.5', '53.5', '55.5', '56.5', '57.5', '58.5',
  '59.5', '60.5', '61.5', '62.5', '63.5', '65.5', '67.5', '69.5',
]
export const H1_TOTAL_LINES = [
  '24.5', '25.5', '26.5', '27.5', '28.5', '29.5', '30.5', '31.5', '32.5', '33.5', '34.5',
]
export const TEAM_TOTAL_LINES = [
  '23.5', '24.5', '25.5', '26.5', '27.5', '28.5', '29.5', '30.5', '31.5', '32.5', '33.5', '34.5',
]
export const FT_HCP_SPREADS = [
  -9.5, -7.5, -6.5, -5.5, -4.5, -3.5, -2.5, -1.5, -0.5,
  0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 9.5,
]
export const H1_HCP_SPREADS = [-4.5, -3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5, 4.5]

const DEFAULT_BASE_MEN = {
  reg_gf_per_game: 30.27,
  home_reg_boost: 0.54,
  h1_share: 0.495,
  draw_rate: 0.082,
  total_sd: 7.28,
  margin_sd: 6.84,
}

const DEFAULT_BASE_WOMEN = {
  reg_gf_per_game: 28.75,
  home_reg_boost: 0.46,
  h1_share: 0.496,
  draw_rate: 0.055,
  total_sd: 7.45,
  margin_sd: 8.27,
}

function erfApprox(x) {
  const sign = x >= 0 ? 1 : -1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-ax * ax)
  return sign * y
}

function normCdf(z) {
  return 0.5 * (1 + erfApprox(z / Math.SQRT2))
}

const _T_TABLE_14 = (() => {
  const df = 14.0
  const nPts = 2401
  const xs = new Float64Array(nPts)
  const cdf = new Float64Array(nPts)
  const dx = 24.0 / 2400.0
  // C = Gamma(7.5) / (sqrt(14 * pi) * Gamma(7)) ~= 0.39173
  const c = 0.3917309
  let acc = 0
  for (let i = 0; i < nPts; i++) {
    const x = -12.0 + i * dx
    xs[i] = x
    acc += c * Math.pow(1 + (x * x) / df, -0.5 * (df + 1)) * dx
    cdf[i] = acc
  }
  const top = cdf[nPts - 1] || 1
  for (let i = 0; i < nPts; i++) {
    cdf[i] = Math.min(1 - 1e-6, Math.max(1e-6, cdf[i] / top))
  }
  return cdf
})()

function studentTCdf14(z) {
  if (z <= -12.0) return 1e-6
  if (z >= 12.0) return 1 - 1e-6
  const pos = (z + 12.0) * 100.0
  const idx = Math.floor(pos)
  if (idx >= 2400) return _T_TABLE_14[2400]
  const frac = pos - idx
  return _T_TABLE_14[idx] + frac * (_T_TABLE_14[idx + 1] - _T_TABLE_14[idx])
}

export function calcHandballEv(pModel, decOdds) {
  const base = calcEvAndKelly(pModel, decOdds)
  if (!base) return null
  const tier = base.evPct >= 2.5 ? 'BET' : (base.evPct >= 0.5 ? 'LEAN' : 'PASS')
  return { ...base, tier }
}

export function evaluateHandballMatchup(
  home,
  away,
  baseline = null,
  options = {}
) {
  const {
    homeB2b = false,
    awayB2b = false,
    homeCongested = false,
    awayCongested = false,
    recentWeight = 0.20,
    ridgeWeight = 0.72,
    b2bPenalty = 0.35,
    shortRestPenalty = 0.12,
  } = options

  const isWomen = (home?.gender === 'WOMEN') || (away?.gender === 'WOMEN') || String(home?.league || '').includes('WOMEN')
  const base = { ...(isWomen ? DEFAULT_BASE_WOMEN : DEFAULT_BASE_MEN), ...(baseline || {}) }
  const avgG = Math.max(18.0, base.reg_gf_per_game)
  const hb = base.home_reg_boost
  const h1Base = base.h1_share

  const wh = Math.min(1.0, ((home?.matches_played ?? 0) + 2.0) / 14.0)
  const wa = Math.min(1.0, ((away?.matches_played ?? 0) + 2.0) / 14.0)

  const attH = wh * ((1 - recentWeight) * (home?.att_reg ?? avgG) + recentWeight * (home?.att_recent ?? home?.att_reg ?? avgG)) + (1 - wh) * avgG
  const defH = wh * ((1 - recentWeight) * (home?.def_reg ?? avgG) + recentWeight * (home?.def_recent ?? home?.def_reg ?? avgG)) + (1 - wh) * avgG
  const attA = wa * ((1 - recentWeight) * (away?.att_reg ?? avgG) + recentWeight * (away?.att_recent ?? away?.att_reg ?? avgG)) + (1 - wa) * avgG
  const defA = wa * ((1 - recentWeight) * (away?.def_reg ?? avgG) + recentWeight * (away?.def_recent ?? away?.def_reg ?? avgG)) + (1 - wa) * avgG

  const profTotDev = (attH - avgG) + (defA - avgG) + (attA - avgG) + (defH - avgG)
  const profMarPure = ((attH - avgG) + (defA - avgG)) - ((attA - avgG) + (defH - avgG))
  const hcaGoals = 2.0 * hb
  const eloMarPure = ((home?.elo ?? 1500) - (away?.elo ?? 1500)) / 40.0

  let muTot
  let muMar
  if (home?.ridge_off != null && away?.ridge_def != null && away?.ridge_off != null && home?.ridge_def != null) {
    const rTotDev = Number(home.ridge_off) + Number(away.ridge_def) + Number(away.ridge_off) + Number(home.ridge_def)
    const rMar = (Number(home.ridge_off) + Number(away.ridge_def)) - (Number(away.ridge_off) + Number(home.ridge_def)) + hcaGoals
    muTot = 2.0 * avgG + 0.62 * profTotDev + 0.50 * rTotDev + 0.16
    muMar = ridgeWeight * rMar + (1 - ridgeWeight) * (profMarPure + hcaGoals) + 0.12 * eloMarPure
  } else {
    muTot = 2.0 * avgG + 0.85 * profTotDev + 0.16
    muMar = hcaGoals + 0.88 * profMarPure + 0.24 * eloMarPure
  }

  if (homeB2b && !awayB2b) muMar -= b2bPenalty
  else if (awayB2b && !homeB2b) muMar += b2bPenalty
  if (homeCongested && !awayCongested) muMar -= shortRestPenalty
  else if (awayCongested && !homeCongested) muMar += shortRestPenalty

  const muH = Math.max(17.5, Math.min(45.0, 0.5 * (muTot + muMar)))
  const muA = Math.max(17.5, Math.min(45.0, 0.5 * (muTot - muMar)))
  muTot = muH + muA
  muMar = muH - muA

  const h1OffH = ((home?.h1_share_off ?? (h1Base * 100)) / 100)
  const h1DefA = ((away?.h1_share_def ?? (h1Base * 100)) / 100)
  const h1OffA = ((away?.h1_share_off ?? (h1Base * 100)) / 100)
  const h1DefH = ((home?.h1_share_def ?? (h1Base * 100)) / 100)

  const h1ShH = Math.max(0.45, Math.min(0.54, 0.72 * h1Base + 0.14 * h1OffH + 0.14 * h1DefA))
  const h1ShA = Math.max(0.45, Math.min(0.54, 0.72 * h1Base + 0.14 * h1OffA + 0.14 * h1DefH))
  const muHH1 = muH * h1ShH
  const muAH1 = muA * h1ShA
  const muTotH1 = muHH1 + muAH1
  const muMarH1 = muHH1 - muAH1

  const condTotAnchor = 6.65
  const condMarAnchor = isWomen ? 5.58 : 5.08
  const sdTotal = Math.max(5.2, Math.min(8.2, 0.70 * condTotAnchor + 0.15 * (home?.total_sd_team ?? condTotAnchor) + 0.15 * (away?.total_sd_team ?? condTotAnchor)))
  const sdMargin = Math.max(4.3, Math.min(7.2, 0.75 * condMarAnchor + 0.125 * (home?.margin_sd_team ?? condMarAnchor) + 0.125 * (away?.margin_sd_team ?? condMarAnchor)))

  // Var(t_14) = 14 / 12
  const tv = Math.sqrt(14.0 / 12.0)
  const scaleM = sdMargin / tv
  const pad = isWomen ? 0.04 : 0.08

  let pRegH = 1.0 - studentTCdf14((0.5 + pad - muMar) / scaleM)
  let pRegA = studentTCdf14((-0.5 - pad - muMar) / scaleM)
  let pRegD = Math.max(0.005, 1.0 - pRegH - pRegA)
  const rSum = pRegH + pRegD + pRegA
  pRegH /= rSum
  pRegD /= rSum
  pRegA /= rSum

  const dnbDen = Math.max(1e-9, pRegH + pRegA)
  const pHomeWin = pRegH / dnbDen
  const pAwayWin = pRegA / dnbDen

  const sdT1 = Math.max(3.2, sdTotal * 0.64)
  const scaleM1 = Math.max(2.8, (sdMargin * 0.68) / tv)
  const sdTeam = Math.max(3.1, 0.50 * Math.hypot(sdTotal, sdMargin))

  const p1hH = 1.0 - studentTCdf14((0.5 - muMarH1) / scaleM1)
  const p1hA = studentTCdf14((-0.5 - muMarH1) / scaleM1)
  const p1hD = Math.max(0.005, 1.0 - p1hH - p1hA)

  // HT/FT Quadrature
  const rho = isWomen ? 0.834 : 0.794
  const mftCondSd = sdMargin * Math.sqrt(Math.max(0.05, 1 - rho * rho))
  const nGrid = 71
  const zMin = -4.2
  const dz = 8.4 / (nGrid - 1)
  let pHH = 0, pAA = 0, pDH = 0, pDA = 0, pHA = 0, pAH = 0
  for (let i = 0; i < nGrid; i++) {
    const z = zMin + i * dz
    const w = (Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI)) * dz
    const m1 = muMarH1 + (sdMargin * 0.68) * z
    const condMu = muMar + rho * (sdMargin / Math.max(1.0, sdMargin * 0.68)) * (m1 - muMarH1)
    const qH = 1.0 - normCdf((0.5 + pad - condMu) / mftCondSd)
    const qA = normCdf((-0.5 - pad - condMu) / mftCondSd)
    if (m1 > 0.5) {
      pHH += w * qH
      pHA += w * qA
    } else if (m1 < -0.5) {
      pAA += w * qA
      pAH += w * qH
    } else {
      pDH += w * qH
      pDA += w * qA
    }
  }

  const ftHandicaps = {}
  for (const sp of FT_HCP_SPREADS) {
    const hc = 1.0 - studentTCdf14((-sp - muMar) / scaleM)
    const key = `home_${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`
    ftHandicaps[key] = { home_cover: hc, away_cover: 1.0 - hc, line: sp }
  }

  const h1Handicaps = {}
  for (const sp of H1_HCP_SPREADS) {
    const hc = 1.0 - studentTCdf14((-sp - muMarH1) / scaleM1)
    const key = `home_1h_${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`
    h1Handicaps[key] = { home_cover: hc, away_cover: 1.0 - hc, line: sp }
  }

  const ftTotalsOu = {}
  for (const ls of FT_TOTAL_LINES) {
    const ov = 1.0 - normCdf((Number(ls) - muTot) / sdTotal)
    ftTotalsOu[ls] = { over: ov, under: 1.0 - ov }
  }

  const h1TotalsOu = {}
  for (const ls of H1_TOTAL_LINES) {
    const ov = 1.0 - normCdf((Number(ls) - muTotH1) / sdT1)
    h1TotalsOu[ls] = { over: ov, under: 1.0 - ov }
  }

  const teamTotalsOu = { home: {}, away: {} }
  for (const ls of TEAM_TOTAL_LINES) {
    const oh = 1.0 - normCdf((Number(ls) - muH) / sdTeam)
    const oa = 1.0 - normCdf((Number(ls) - muA) / sdTeam)
    teamTotalsOu.home[ls] = { over: oh, under: 1.0 - oh }
    teamTotalsOu.away[ls] = { over: oa, under: 1.0 - oa }
  }

  return {
    p_home_win: pHomeWin,
    p_away_win: pAwayWin,
    reg_60m: { home: pRegH, draw: pRegD, away: pRegA },
    double_chance: {
      '1X': Math.min(0.9999, pRegH + pRegD),
      'X2': Math.min(0.9999, pRegA + pRegD),
      '12': Math.min(0.9999, pRegH + pRegA),
    },
    p_1h: { home: p1hH, draw: p1hD, away: p1hA },
    fair_odds: {
      reg_home: 1 / Math.max(pRegH, 1e-4),
      reg_draw: 1 / Math.max(pRegD, 1e-4),
      reg_away: 1 / Math.max(pRegA, 1e-4),
      dnb_home: 1 / Math.max(pHomeWin, 1e-4),
      dnb_away: 1 / Math.max(pAwayWin, 1e-4),
      dc_1x: 1 / Math.max(pRegH + pRegD, 1e-4),
      dc_x2: 1 / Math.max(pRegA + pRegD, 1e-4),
    },
    expected_home_goals: muH,
    expected_away_goals: muA,
    expected_total: muTot,
    expected_margin: muMar,
    expected_1h_total: muTotH1,
    expected_1h_margin: muMarH1,
    ft_handicaps: ftHandicaps,
    h1_handicaps: h1Handicaps,
    ft_totals_ou: ftTotalsOu,
    h1_totals_ou: h1TotalsOu,
    team_totals_ou: teamTotalsOu,
    ht_ft: { 'H/H': pHH, 'A/A': pAA, 'D/H': pDH, 'D/A': pDA, 'H/A': pHA, 'A/H': pAH },
  }
}
