/**
 * Client-side Volleyball Top-Down Bo5 DP & EV Calculator.
 * Mirrors ncaa-api/volleyball/top_down_vb.py mathematically so the web UI computes
 * Fair ML, Best-of-5 Scoreline Matrix, Total Sets O/U 3.5/4.5, Set Handicaps,
 * Total Match Points O/U, Point Handicaps, Team Totals, Set 1 O/U, and EV/Kelly edges live.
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

export const TOTAL_POINT_LINES = [
  '132.5', '136.5', '140.5', '145.5', '150.5', '155.5', '160.5', '165.5',
  '170.5', '174.5', '176.5', '178.5', '180.5', '182.5', '184.5', '186.5', '190.5', '195.5',
]
export const POINT_HCP_SPREADS = [
  -18.5, -16.5, -14.5, -12.5, -10.5, -8.5, -6.5, -4.5, -2.5,
  2.5, 4.5, 6.5, 8.5, 10.5, 12.5, 14.5, 16.5, 18.5,
]
export const SET_HCP_SPREADS = [-2.5, -1.5, 1.5, 2.5]
export const S1_TOTAL_LINES = ['43.5', '44.5', '45.5', '46.5', '47.5']
export const TEAM_POINT_LINES = ['68.5', '72.5', '75.5', '78.5', '82.5', '86.5', '90.5', '94.5', '98.5']

const GH7_NODES = [-3.7504397177, -2.3667594108, -1.1544053948, 0.0, 1.1544053948, 2.3667594108, 3.7504397177]
const GH7_WEIGHTS = [0.0005482689, 0.0307571240, 0.2401231786, 0.4571428571, 0.2401231786, 0.0307571240, 0.0005482689]

const DEFAULT_MEN = { home_set_pct: 0.543, pts_per_25set: 45.94, pts_per_15set: 28.00 }
const DEFAULT_WOMEN = { home_set_pct: 0.531, pts_per_25set: 44.85, pts_per_15set: 26.96 }

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function logit(p) {
  const c = clamp(p, 0.002, 0.998)
  return Math.log(c / (1 - c))
}

function sigmoid(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x))
  const ex = Math.exp(x)
  return ex / (1 + ex)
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

function solveBo5Fixed(ps25, ps15) {
  let dp = new Map([
    ['1:1:0', ps25],
    ['0:0:1', 1 - ps25],
  ])
  const s1Finals = new Map()
  for (let step = 1; step < 5; step++) {
    const nxt = new Map()
    for (const [k, pr] of dp.entries()) {
      const [s1w, h, a] = k.split(':').map(Number)
      if (h === 3 || a === 3) {
        s1Finals.set(k, (s1Finals.get(k) || 0) + pr)
        continue
      }
      const pS = (h === 2 && a === 2) ? ps15 : ps25
      if (h + 1 === 3) {
        const fk = `${s1w}:${h + 1}:${a}`
        s1Finals.set(fk, (s1Finals.get(fk) || 0) + pr * pS)
      } else {
        const nk = `${s1w}:${h + 1}:${a}`
        nxt.set(nk, (nxt.get(nk) || 0) + pr * pS)
      }
      if (a + 1 === 3) {
        const fk = `${s1w}:${h}:${a + 1}`
        s1Finals.set(fk, (s1Finals.get(fk) || 0) + pr * (1 - pS))
      } else {
        const nk = `${s1w}:${h}:${a + 1}`
        nxt.set(nk, (nxt.get(nk) || 0) + pr * (1 - pS))
      }
    }
    dp = nxt
  }
  for (const [k, pr] of dp.entries()) {
    const [, h, a] = k.split(':').map(Number)
    if (h === 3 || a === 3) s1Finals.set(k, (s1Finals.get(k) || 0) + pr)
  }
  const scores = new Map()
  for (const [k, pr] of s1Finals.entries()) {
    const [, h, a] = k.split(':')
    const sk = `${h}-${a}`
    scores.set(sk, (scores.get(sk) || 0) + pr)
  }
  return { scores, s1Finals }
}

export function calcVolleyballEv(pModel, decOdds) {
  const base = calcEvAndKelly(pModel, decOdds)
  if (!base) return null
  const tier = base.evPct >= 2.5 ? 'BET' : (base.evPct >= 0.5 ? 'LEAN' : 'PASS')
  return { ...base, tier }
}

export function evaluateVolleyballMatchup(home, away, baseline = null, options = {}) {
  const { homeB2b = false, awayB2b = false, ridgeWeight = 0.62 } = options
  const isWomen = (home?.gender === 'WOMEN') || (away?.gender === 'WOMEN') || String(home?.league || '').endsWith('_W')
  const base = { ...(isWomen ? DEFAULT_WOMEN : DEFAULT_MEN), ...(baseline || {}) }
  const hcaLogit = logit(base.home_set_pct ?? 0.54)
  const base25 = base.pts_per_25set ?? 45.5
  const base15 = base.pts_per_15set ?? 27.5

  const wh = Math.min(1.0, ((home?.matches_played ?? 0) + 2.0) / 12.0)
  const wa = Math.min(1.0, ((away?.matches_played ?? 0) + 2.0) / 12.0)

  const pdH = wh * (0.78 * (home?.pt_diff_per_set ?? 0) + 0.22 * (home?.pt_diff_recent ?? home?.pt_diff_per_set ?? 0))
  const pdA = wa * (0.78 * (away?.pt_diff_per_set ?? 0) + 0.22 * (away?.pt_diff_recent ?? away?.pt_diff_per_set ?? 0))
  const profPdDiff = pdH - pdA

  const setH = 0.50 + wh * (0.78 * ((home?.set_win_pct ?? 50) / 100) + 0.22 * ((home?.set_win_pct_recent ?? home?.set_win_pct ?? 50) / 100) - 0.50)
  const setA = 0.50 + wa * (0.78 * ((away?.set_win_pct ?? 50) / 100) + 0.22 * ((away?.set_win_pct_recent ?? away?.set_win_pct ?? 50) / 100) - 0.50)
  const setLogitDiff = logit(setH) - logit(setA)
  const eloDiff = ((home?.elo ?? 1500) - (away?.elo ?? 1500)) / 100.0

  const profSetLogit = 0.85 * hcaLogit + 0.29 * profPdDiff + 0.45 * setLogitDiff + 0.06 * eloDiff
  let baseSetLogit = profSetLogit
  if (home?.ridge_net != null && away?.ridge_net != null) {
    const rPd = (Number(home.ridge_net) - Number(away.ridge_net)) + (base.home_pt_pct ? (2 * base.home_pt_pct - 1) * base25 : 0.55)
    const ridgeSetLogit = -0.05 + 0.45 * rPd
    baseSetLogit = ridgeWeight * ridgeSetLogit + (1 - ridgeWeight) * profSetLogit
  }
  if (homeB2b && !awayB2b) baseSetLogit -= 0.14
  else if (awayB2b && !homeB2b) baseSetLogit += 0.14
  baseSetLogit = clamp(baseSetLogit, -2.9, 2.9)

  const pSet25 = sigmoid(baseSetLogit)
  const sigF = isWomen ? 0.86 : 0.80
  const s1Nudge = 0.20 * (logit(0.50 + wh * (((home?.s1_win_pct ?? 50) / 100) - 0.50)) - logit(0.50 + wa * (((away?.s1_win_pct ?? 50) / 100) - 0.50)))
  const pS1Team = sigmoid(baseSetLogit + s1Nudge)

  const paceAdj = 0.24 * (((home?.pts_per_set_env ?? base25) - base25) + ((away?.pts_per_set_env ?? base25) - base25))
  const parity = 4 * pSet25 * (1 - pSet25)
  const gapPtsAdj = -3.8 * (1 - parity)
  const set25PtsExp = clamp(base25 + paceAdj + 0.12 * gapPtsAdj, 39.0, 49.5)
  const set15PtsExp = clamp(base15 + 0.55 * paceAdj + 0.10 * gapPtsAdj, 23.5, 30.5)

  const aggScores = new Map()
  const aggS1 = new Map()
  for (let i = 0; i < GH7_NODES.length; i++) {
    const al = baseSetLogit + sigF * GH7_NODES[i]
    const w = GH7_WEIGHTS[i]
    const { scores, s1Finals } = solveBo5Fixed(sigmoid(al), sigmoid(0.775 * al))
    for (const [sk, pr] of scores.entries()) aggScores.set(sk, (aggScores.get(sk) || 0) + w * pr)
    for (const [fk, pr] of s1Finals.entries()) aggS1.set(fk, (aggS1.get(fk) || 0) + w * pr)
  }

  let rawS1H = 0
  let pHH = 0, pAA = 0, pHA = 0, pAH = 0
  for (const [fk, pr] of aggS1.entries()) {
    const [s1w, h, a] = fk.split(':').map(Number)
    if (s1w === 1) rawS1H += pr
    if (s1w === 1 && h === 3) pHH += pr
    if (s1w === 0 && a === 3) pAA += pr
    if (s1w === 1 && a === 3) pHA += pr
    if (s1w === 0 && h === 3) pAH += pr
  }
  const pS1Home = 0.72 * rawS1H + 0.28 * pS1Team

  const p30 = aggScores.get('3-0') || 0
  const p31 = aggScores.get('3-1') || 0
  const p32 = aggScores.get('3-2') || 0
  const p23 = aggScores.get('2-3') || 0
  const p13 = aggScores.get('1-3') || 0
  const p03 = aggScores.get('0-3') || 0

  const pHomeWin = p30 + p31 + p32
  const pAwayWin = p23 + p13 + p03
  const p3sets = p30 + p03
  const p4sets = p31 + p13
  const p5sets = p32 + p23
  const expSets = 3 * p3sets + 4 * p4sets + 5 * p5sets

  const tilt = 1.8 * (2 * pSet25 - 1)
  const baseRef = isWomen ? 44.85 : 45.94
  const setOff = set25PtsExp - baseRef

  const scMoments = [
    ['3-0', p30, 3 * set25PtsExp - 2.2 + 0.4 * setOff, 8.45, (17.2 - 0.8 * setOff) + 1.4 * Math.abs(tilt), 6.20],
    ['3-1', p31, 4 * set25PtsExp - 0.4 + 0.5 * setOff, 8.85, 11.7 + 1.1 * tilt, 6.30],
    ['3-2', p32, 4 * set25PtsExp + set15PtsExp + 0.2, 9.95, 4.7 + 0.9 * tilt, 6.30],
    ['2-3', p23, 4 * set25PtsExp + set15PtsExp + 0.2, 9.95, -(4.7 - 0.9 * tilt), 6.30],
    ['1-3', p13, 4 * set25PtsExp - 0.4 + 0.5 * setOff, 8.85, -(11.7 - 1.1 * tilt), 6.30],
    ['0-3', p03, 3 * set25PtsExp - 2.2 + 0.4 * setOff, 8.45, -((17.2 - 0.8 * setOff) + 1.4 * Math.abs(tilt)), 6.20],
  ]

  let expTotPts = 0, expPtDiff = 0
  for (const [, pr, mt, , md] of scMoments) {
    expTotPts += pr * mt
    expPtDiff += pr * md
  }

  const totalPointsOu = {}
  for (const ls of TOTAL_POINT_LINES) {
    const lv = Number(ls)
    let ov = 0
    for (const [, pr, mt, st] of scMoments) ov += pr * (1 - normCdf((lv - mt) / st))
    totalPointsOu[ls] = { over: ov, under: 1 - ov }
  }

  const pointHandicaps = {}
  for (const sp of POINT_HCP_SPREADS) {
    let hc = 0
    for (const [, pr, , , md, sd] of scMoments) hc += pr * (1 - normCdf((-sp - md) / sd))
    const key = `home_${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`
    pointHandicaps[key] = { home_cover: hc, away_cover: 1 - hc, line: sp }
  }

  const teamPointsOu = { home: {}, away: {} }
  for (const ls of TEAM_POINT_LINES) {
    const lv = Number(ls)
    let oh = 0, oa = 0
    for (const [, pr, mt, st, md, sd] of scMoments) {
      const sdP = 0.5 * Math.hypot(st, sd)
      oh += pr * (1 - normCdf((lv - 0.5 * (mt + md)) / sdP))
      oa += pr * (1 - normCdf((lv - 0.5 * (mt - md)) / sdP))
    }
    teamPointsOu.home[ls] = { over: oh, under: 1 - oh }
    teamPointsOu.away[ls] = { over: oa, under: 1 - oa }
  }

  const s1TotalsOu = {}
  const sdS1 = isWomen ? 4.55 : 4.75
  for (const ls of S1_TOTAL_LINES) {
    const ov = 1 - normCdf((Number(ls) - set25PtsExp) / sdS1)
    s1TotalsOu[ls] = { over: ov, under: 1 - ov }
  }

  return {
    p_home_win: pHomeWin,
    p_away_win: pAwayWin,
    fair_odds_home: 1 / Math.max(pHomeWin, 1e-4),
    fair_odds_away: 1 / Math.max(pAwayWin, 1e-4),
    p_s1_home: pS1Home,
    p_s1_away: 1 - pS1Home,
    score_probs: { '3-0': p30, '3-1': p31, '3-2': p32, '2-3': p23, '1-3': p13, '0-3': p03 },
    set_counts: { 3: p3sets, 4: p4sets, 5: p5sets },
    total_sets_ou: {
      '3.5': { over: 1 - p3sets, under: p3sets },
      '4.5': { over: p5sets, under: 1 - p5sets },
    },
    set_handicaps: {
      'home_-1.5': { home_cover: p30 + p31, away_cover: 1 - (p30 + p31), line: -1.5 },
      'home_+1.5': { home_cover: 1 - (p03 + p13), away_cover: p03 + p13, line: 1.5 },
      'home_-2.5': { home_cover: p30, away_cover: 1 - p30, line: -2.5 },
      'home_+2.5': { home_cover: 1 - p03, away_cover: p03, line: 2.5 },
    },
    total_points_ou: totalPointsOu,
    point_handicaps: pointHandicaps,
    team_points_ou: teamPointsOu,
    s1_totals_ou: s1TotalsOu,
    s1_match: { 'H/H': pHH, 'A/A': pAA, 'H/A': pHA, 'A/H': pAH },
    expected_sets: expSets,
    expected_total_points: expTotPts,
    expected_point_diff: expPtDiff,
    expected_home_points: 0.5 * (expTotPts + expPtDiff),
    expected_away_points: 0.5 * (expTotPts - expPtDiff),
    expected_s1_total: set25PtsExp,
  }
}
