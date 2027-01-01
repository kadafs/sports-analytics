/**
 * Client-side Ice Hockey Analytic Poisson / Dixon-Coles & EV Calculator.
 * Mirrors ncaa-api/hockey/poisson_mc_hockey.py mathematically so the web UI
 * computes interactive Fair ML, 60m Regulation 3-Way, Puckline +/-1.5,
 * Totals O/U, 1st Period O/U, BTTS 2+, and EV/Kelly edges live.
 */

import { parseOddsToDecimal, decimalToAmerican, calcEvAndKelly, lookupOuProb, pickBalancedOu, pickTeamTotalDisplay } from './dartsEngine'

export { parseOddsToDecimal, decimalToAmerican, lookupOuProb, pickBalancedOu, pickTeamTotalDisplay }

export function lookupHockeyTotalProb(totalsOu, line) {
  if (!totalsOu) return null
  const dnpMap = {}
  for (const [k, v] of Object.entries(totalsOu)) {
    if (v && (v.over_dnp != null || v.over != null)) {
      dnpMap[k] = { over: v.over_dnp ?? v.over, under: v.under_dnp ?? v.under }
    }
  }
  return lookupOuProb(dnpMap, line)
}

const MAX_GOALS = 14
const TOTAL_LINES = ['3.5', '4.5', '5.5', '6.0', '6.5', '7.5']
const P1_LINES = ['0.5', '1.5', '2.5']
const TEAM_TOTAL_LINES = ['1.5', '2.5', '3.5']

function teamTotalsFromMatrix(mat) {
  const n = mat.length
  const pmfH = new Float64Array(n)
  const pmfA = new Float64Array(n)
  let totalSum = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const p = mat[i][j]
      pmfH[i] += p
      pmfA[j] += p
      totalSum += p
    }
  }
  const inv = totalSum > 0 ? 1 / totalSum : 1
  const calcSide = (pmf) => {
    const out = {}
    for (const ls of TEAM_TOTAL_LINES) {
      const lv = parseFloat(ls)
      let over = 0
      let under = 0
      for (let k = 0; k < n; k++) {
        if (k > lv) over += pmf[k] * inv
        else if (k < lv) under += pmf[k] * inv
      }
      out[ls] = {
        over: Number(over.toFixed(4)),
        under: Number(under.toFixed(4)),
      }
    }
    return out
  }
  return { home: calcSide(pmfH), away: calcSide(pmfA) }
}

const DEFAULT_BASE = {
  reg_gf_per_game: 2.95,
  home_reg_boost: 0.16,
  p1_share: 0.295,
  home_ot_win_prob: 0.525,
  pp_pct: 0.21,
  pp_opps_per_game: 2.9,
  pre_en_damp: 0.985,
  elo_shift_scale: 0.12,
}

function poissonPmf(lam, kMax = MAX_GOALS) {
  const safeLam = Math.max(0.05, lam)
  const p = new Float64Array(kMax + 1)
  p[0] = Math.exp(-safeLam)
  let sum = p[0]
  for (let k = 1; k <= kMax; k++) {
    p[k] = (p[k - 1] * safeLam) / k
    sum += p[k]
  }
  if (sum > 0) {
    for (let k = 0; k <= kMax; k++) p[k] /= sum
  }
  return p
}

function negBinPmf(lam, r, kMax = 7) {
  const safeR = Math.max(4.0, r)
  const prob = safeR / (safeR + Math.max(0.05, lam))
  const p = new Float64Array(kMax + 1)
  p[0] = Math.pow(prob, safeR)
  let sum = p[0]
  for (let k = 1; k <= kMax; k++) {
    p[k] = p[k - 1] * ((safeR + k - 1) / k) * (1 - prob)
    sum += p[k]
  }
  if (sum > 0) {
    for (let k = 0; k <= kMax; k++) p[k] /= sum
  }
  return p
}

export function calcHockeyEv(pModel, decOdds) {
  const base = calcEvAndKelly(pModel, decOdds)
  if (!base) return null
  const tier = base.evPct >= 2.5 ? 'BET' : (base.evPct >= 0.5 ? 'LEAN' : 'PASS')
  return { ...base, tier }
}

export function evaluateHockeyMatchup(
  home,
  away,
  baseline = DEFAULT_BASE,
  options = {}
) {
  const {
    homeB2b = false,
    awayB2b = false,
    tieBoost = 0.16,
    en1Eng = 0.18,
    en1Tie = 0.12,
    en2Eng = 0.20,
    goalieWeight = 0.55,
    eloShiftScale = null,
    stWeight = 0.40,
  } = options

  const base = { ...DEFAULT_BASE, ...(baseline || {}) }
  const avgG = Math.max(1.2, base.reg_gf_per_game)
  const hb = base.home_reg_boost
  const ppOpps = base.pp_opps_per_game ?? 3.0

  const hAtt = home?.att_reg ?? avgG
  const hDef = home?.def_reg ?? avgG
  const aAtt = away?.att_reg ?? avgG
  const aDef = away?.def_reg ?? avgG

  const ratioH = (hAtt / avgG) * (aDef / avgG)
  const ratioA = (aAtt / avgG) * (hDef / avgG)
  let muH = avgG * Math.pow(Math.max(0.45, ratioH), 0.96) + hb
  let muA = avgG * Math.pow(Math.max(0.45, ratioA), 0.96) - hb

  const hAttRec = home?.att_recent ?? hAtt
  const hDefRec = home?.def_recent ?? hDef
  const aAttRec = away?.att_recent ?? aAtt
  const aDefRec = away?.def_recent ?? aDef
  const recH = avgG * Math.pow(Math.max(0.45, (hAttRec / avgG) * (aDefRec / avgG)), 0.85) + hb
  const recA = avgG * Math.pow(Math.max(0.45, (aAttRec / avgG) * (hDefRec / avgG)), 0.85) - hb
  muH = 0.88 * muH + 0.12 * recH
  muA = 0.88 * muA + 0.12 * recA

  const hPp = (home?.pp_pct ?? base.pp_pct * 100) / 100
  const aPk = (away?.pk_pct ?? (1 - base.pp_pct) * 100) / 100
  const aPp = (away?.pp_pct ?? base.pp_pct * 100) / 100
  const hPk = (home?.pk_pct ?? (1 - base.pp_pct) * 100) / 100

  muH += Math.max(-0.22, Math.min(0.22, (hPp - (1 - aPk)) * ppOpps * stWeight))
  muA += Math.max(-0.22, Math.min(0.22, (aPp - (1 - hPk)) * ppOpps * stWeight))

  const hGsax = home?.default_goalie?.gsax_per_60 ?? 0
  const aGsax = away?.default_goalie?.gsax_per_60 ?? 0
  muH -= Math.max(-0.30, Math.min(0.30, goalieWeight * aGsax))
  muA -= Math.max(-0.30, Math.min(0.30, goalieWeight * hGsax))

  if (homeB2b && !awayB2b) {
    muH -= 0.16
    muA += 0.04
  } else if (awayB2b && !homeB2b) {
    muA -= 0.20
    muH += 0.14
  } else if (homeB2b && awayB2b) {
    muH -= 0.03
    muA -= 0.03
  }

  const effEloScale = eloShiftScale ?? base.elo_shift_scale ?? 0.12
  const preEnDamp = base.pre_en_damp ?? 0.985
  const eloDiff = ((home?.elo ?? 1500) + 28.0) - (away?.elo ?? 1500)
  const eloShift = Math.max(-0.25, Math.min(0.25, (eloDiff / 400.0) * effEloScale))
  muH += eloShift
  muA -= eloShift

  muH = Math.max(1.05, Math.min(5.20, muH))
  muA = Math.max(0.95, Math.min(5.00, muA))

  const p1ShareLg = base.p1_share
  const hP1Team = (home?.matches_played ?? 0) >= 15 && home?.p1_gf ? (home.p1_gf / Math.max(1.0, hAtt)) : p1ShareLg
  const aP1Team = (away?.matches_played ?? 0) >= 15 && away?.p1_gf ? (away.p1_gf / Math.max(1.0, aAtt)) : p1ShareLg
  const p1HShare = Math.max(0.24, Math.min(0.35, 0.90 * p1ShareLg + 0.10 * hP1Team))
  const p1AShare = Math.max(0.24, Math.min(0.35, 0.90 * p1ShareLg + 0.10 * aP1Team))
  const muHP1 = muH * p1HShare
  const muAP1 = muA * p1AShare

  const pOtHome = Math.max(
    0.35,
    Math.min(0.68, (base.home_ot_win_prob ?? 0.525) + 0.055 * Math.tanh((muH - muA) / 0.85) + 0.03 * Math.tanh(eloDiff / 180.0))
  )

  const n = MAX_GOALS + 1
  const regMat = Array.from({ length: n }, () => new Float64Array(n))
  const ph = poissonPmf(muH * preEnDamp)
  const pa = poissonPmf(muA * preEnDamp)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      regMat[i][j] = ph[i] * pa[j]
    }
  }

  if (tieBoost > 0) {
    for (let i = 0; i < 6; i++) regMat[i][i] *= (1 + tieBoost)
  }

  let matSum = 0
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) matSum += regMat[i][j]
  if (matSum > 0) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) regMat[i][j] /= matSum

  const adjReg = regMat.map(row => new Float64Array(row))
  if (en1Eng > 0 || en1Tie > 0) {
    for (let i = 0; i < n - 2; i++) {
      const mh = regMat[i + 1][i]
      adjReg[i + 1][i] -= mh * (en1Eng + en1Tie)
      adjReg[i + 2][i] += mh * en1Eng
      adjReg[i + 1][i + 1] += mh * en1Tie

      const ma = regMat[i][i + 1]
      adjReg[i][i + 1] -= ma * (en1Eng + en1Tie)
      adjReg[i][i + 2] += ma * en1Eng
      adjReg[i + 1][i + 1] += ma * en1Tie
    }
  }
  if (en2Eng > 0) {
    for (let i = 0; i < n - 3; i++) {
      const mh2 = regMat[i + 2][i]
      adjReg[i + 2][i] -= mh2 * en2Eng
      adjReg[i + 3][i] += mh2 * en2Eng

      const ma2 = regMat[i][i + 2]
      adjReg[i][i + 2] -= ma2 * en2Eng
      adjReg[i][i + 3] += ma2 * en2Eng
    }
  }

  let adjSum = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (adjReg[i][j] < 0) adjReg[i][j] = 0
      adjSum += adjReg[i][j]
    }
  }
  let pRegHome = 0
  let pRegDraw = 0
  let pRegAway = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      adjReg[i][j] /= adjSum || 1
      if (i > j) pRegHome += adjReg[i][j]
      else if (i === j) pRegDraw += adjReg[i][j]
      else pRegAway += adjReg[i][j]
    }
  }

  const finMat = adjReg.map(row => new Float64Array(row))
  for (let i = 0; i < n - 1; i++) {
    const tieP = finMat[i][i]
    finMat[i][i] = 0
    finMat[i + 1][i] += tieP * pOtHome
    finMat[i][i + 1] += tieP * (1 - pOtHome)
  }

  let pHomeWin = 0
  let pAwayWin = 0
  let expFinH = 0
  let expFinA = 0
  let pHm15 = 0
  let pAm15 = 0
  let pHm25 = 0
  let pAm25 = 0
  let btts2 = 0
  const totCounts = {}
  for (const ls of TOTAL_LINES) totCounts[ls] = { over: 0, under: 0, push: 0 }

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const pr = finMat[i][j]
      if (pr <= 0) continue
      const diff = i - j
      const tot = i + j
      if (diff > 0) pHomeWin += pr
      else if (diff < 0) pAwayWin += pr
      expFinH += pr * i
      expFinA += pr * j
      if (diff >= 2) pHm15 += pr
      if (diff <= -2) pAm15 += pr
      if (diff >= 3) pHm25 += pr
      if (diff <= -3) pAm25 += pr
      if (i >= 2 && j >= 2) btts2 += pr
      for (const ls of TOTAL_LINES) {
        const lv = Number(ls)
        if (tot > lv) totCounts[ls].over += pr
        else if (tot < lv) totCounts[ls].under += pr
        else totCounts[ls].push += pr
      }
    }
  }

  const winNorm = pHomeWin + pAwayWin || 1
  pHomeWin /= winNorm
  pAwayWin /= winNorm

  const totalsOu = {}
  for (const ls of TOTAL_LINES) {
    const c = totCounts[ls]
    const denom = c.over + c.under || 1e-9
    totalsOu[ls] = {
      over: c.over,
      under: c.under,
      push: c.push,
      over_dnp: c.over / denom,
      under_dnp: c.under / denom,
    }
  }

  const p1H = poissonPmf(muHP1, 7)
  const p1A = poissonPmf(muAP1, 7)
  const p1Ou = {}
  for (const ls of P1_LINES) {
    const lv = Number(ls)
    let ov = 0
    for (let i = 0; i <= 7; i++) {
      for (let j = 0; j <= 7; j++) {
        if (i + j > lv) ov += p1H[i] * p1A[j]
      }
    }
    p1Ou[ls] = { over: ov, under: 1 - ov }
  }

  return {
    p_home_win: pHomeWin,
    p_away_win: pAwayWin,
    fair_odds_home: 1 / Math.max(pHomeWin, 1e-4),
    fair_odds_away: 1 / Math.max(pAwayWin, 1e-4),
    reg_60m: {
      home: pRegHome,
      draw: pRegDraw,
      away: pRegAway,
      fair_odds_home: 1 / Math.max(pRegHome, 1e-4),
      fair_odds_draw: 1 / Math.max(pRegDraw, 1e-4),
      fair_odds_away: 1 / Math.max(pRegAway, 1e-4),
    },
    expected_home_goals: expFinH,
    expected_away_goals: expFinA,
    expected_total_goals: expFinH + expFinA,
    expected_p1_total: muHP1 + muAP1,
    puckline: {
      'home_-1.5': pHm15,
      'away_+1.5': 1 - pHm15,
      'away_-1.5': pAm15,
      'home_+1.5': 1 - pAm15,
      'home_-2.5': pHm25,
      'away_-2.5': pAm25,
    },
    totals_ou: totalsOu,
    team_totals_ou: {
      incl_ot: teamTotalsFromMatrix(finMat),
      reg_60m: teamTotalsFromMatrix(adjReg),
    },
    p1_ou: p1Ou,
    btts_2plus: btts2,
  }
}
