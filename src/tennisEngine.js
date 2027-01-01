/**
 * Client-side Tennis Hierarchical Point->Game->Tiebreak->Set->Match DP & EV Calculator.
 * Mirrors ncaa-api/tennis/top_down_tennis.py mathematically so the web UI computes
 * Fair ML, Best-of-3 / Best-of-5 Scoreline Matrix, Total Games O/U, Game Handicaps,
 * Player Games Won, Tiebreak Yes/No, Set 1 O/U, 1st Set / Match Double, and EV/Kelly edges live.
 */

import {
  parseOddsToDecimal,
  decimalToAmerican,
  calcEvAndKelly,
  lookupOuProb,
  lookupHcpProb,
  pickBalancedOu,
  pickBalancedHcp,
} from './dartsEngine.js'

export { parseOddsToDecimal, decimalToAmerican, lookupOuProb, lookupHcpProb, pickBalancedOu, pickBalancedHcp }

export const BO3_GAME_LINES = ['17.5', '18.5', '19.5', '20.5', '21.5', '22.5', '23.5', '24.5', '25.5', '26.5']
export const BO5_GAME_LINES = ['28.5', '30.5', '32.5', '34.5', '36.5', '38.5', '40.5', '42.5', '44.5']
export const S1_GAME_LINES = ['8.5', '9.5', '10.5', '12.5']
export const GAME_HCP_SPREADS_BO3 = [-6.5, -5.5, -4.5, -3.5, -2.5, -1.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5]
export const GAME_HCP_SPREADS_BO5 = [-9.5, -7.5, -6.5, -5.5, -4.5, -2.5, 2.5, 4.5, 5.5, 6.5, 7.5, 9.5]
export const PLAYER_GAMES_LINES = ['8.5', '9.5', '10.5', '11.5', '12.5', '13.5', '14.5']

const GH5_NODES = [-2.8569700139, -1.3556261800, 0.0, 1.3556261800, 2.8569700139]
const GH5_WEIGHTS = [0.0112574113, 0.2220759220, 0.5333333333, 0.2220759220, 0.0112574113]

const SURFACE_DEFAULTS = {
  ATP_Hard: { hold_pct: 0.799, spw: 0.647, indoor_hold_boost: 0.020 },
  ATP_Clay: { hold_pct: 0.755, spw: 0.621, indoor_hold_boost: 0.012 },
  ATP_Grass: { hold_pct: 0.833, spw: 0.665, indoor_hold_boost: 0.010 },
  ATP_Carpet: { hold_pct: 0.820, spw: 0.658, indoor_hold_boost: 0.000 },
  WTA_Hard: { hold_pct: 0.648, spw: 0.577, indoor_hold_boost: 0.012 },
  WTA_Clay: { hold_pct: 0.625, spw: 0.566, indoor_hold_boost: 0.008 },
  WTA_Grass: { hold_pct: 0.668, spw: 0.586, indoor_hold_boost: 0.008 },
  WTA_Carpet: { hold_pct: 0.660, spw: 0.582, indoor_hold_boost: 0.000 },
}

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

function logOddsBlend(a, b, base) {
  const ra = clamp(a, 0.01, 0.99)
  const rb = clamp(b, 0.01, 0.99)
  const rl = clamp(base, 0.01, 0.99)
  const c = ((ra / (1 - ra)) * (rb / (1 - rb))) / (rl / (1 - rl))
  return c / (1 + c)
}

function probHoldFromSpw(s) {
  const ss = clamp(s, 0.2, 0.88)
  const q = 1 - ss
  const pPre = Math.pow(ss, 4) * (1 + 4 * q + 10 * q * q)
  const pDeuce = 20 * Math.pow(ss, 3) * Math.pow(q, 3) * ((ss * ss) / Math.max(1e-9, 1 - 2 * ss * q))
  return clamp(pPre + pDeuce, 0.01, 0.995)
}

function spwFromHold(hTarget) {
  let lo = 0.35
  let hi = 0.85
  for (let i = 0; i < 14; i++) {
    const mid = 0.5 * (lo + hi)
    if (probHoldFromSpw(mid) < hTarget) lo = mid
    else hi = mid
  }
  return 0.5 * (lo + hi)
}

function probTbWin(sa, sb, firstA = true) {
  const dp = Array.from({ length: 7 }, () => new Float64Array(7))
  dp[0][0] = 1
  let pWin = 0
  for (let t = 0; t < 12; t++) {
    const isASrv = (Math.floor((t + 1) / 2) % 2) === (firstA ? 0 : 1)
    const pa = isASrv ? sa : (1 - sb)
    const pb = 1 - pa
    for (let a = 0; a <= Math.min(6, t); a++) {
      const b = t - a
      if (b < 0 || b > 6 || (a === 6 && b === 6)) continue
      const pr = dp[a][b]
      if (pr <= 1e-12) continue
      if (a + 1 === 7 && b <= 5) pWin += pr * pa
      else if (a + 1 <= 6) dp[a + 1][b] += pr * pa
      if (b + 1 <= 6) dp[a][b + 1] += pr * pb
    }
  }
  const p66 = dp[6][6]
  if (p66 > 1e-12) {
    const pab = sa * (1 - sb)
    const pba = (1 - sa) * sb
    pWin += p66 * (pab / Math.max(1e-9, pab + pba))
  }
  return clamp(pWin, 0.01, 0.99)
}

function solveSetDist(ha, hb, pTbA) {
  const totals = []
  const map = new Map()
  for (const firstA of [true, false]) {
    const dp = Array.from({ length: 7 }, () => new Float64Array(7))
    dp[0][0] = 1
    const addFin = (ga, gb, pr) => {
      const k = `${ga}:${gb}`
      map.set(k, (map.get(k) || 0) + 0.5 * pr)
    }
    for (let t = 0; t < 12; t++) {
      const aSrv = ((t % 2 === 0) === firstA)
      const pa = aSrv ? ha : (1 - hb)
      const pb = 1 - pa
      for (let a = 0; a <= Math.min(6, t); a++) {
        const b = t - a
        if (b < 0 || b > 6) continue
        if ((a === 6 || b === 6) && !((a === 6 && b === 5) || (a === 5 && b === 6))) continue
        const pr = dp[a][b]
        if (pr <= 1e-12) continue
        if (a === 6 && b === 5) {
          addFin(7, 5, pr * pa)
          dp[6][6] += pr * pb
        } else if (a === 5 && b === 6) {
          dp[6][6] += pr * pa
          addFin(5, 7, pr * pb)
        } else {
          if (a + 1 === 6 && b <= 4) addFin(6, b, pr * pa)
          else dp[a + 1][b] += pr * pa
          if (b + 1 === 6 && a <= 4) addFin(a, 6, pr * pb)
          else dp[a][b + 1] += pr * pb
        }
      }
    }
    const p66 = dp[6][6]
    if (p66 > 1e-12) {
      addFin(7, 6, p66 * pTbA)
      addFin(6, 7, p66 * (1 - pTbA))
    }
  }
  for (const [k, pr] of map.entries()) {
    const [ga, gb] = k.split(':').map(Number)
    totals.push([ga, gb, pr])
  }
  return totals
}

export function calcTennisEv(pModel, decOdds) {
  const base = calcEvAndKelly(pModel, decOdds)
  if (!base) return null
  const tier = base.evPct >= 2.5 ? 'BET' : (base.evPct >= 0.5 ? 'LEAN' : 'PASS')
  return { ...base, tier }
}

export function evaluateTennisMatchup(
  home,
  away,
  surfaceBaselines = null,
  options = {}
) {
  const {
    tour = home?.tour || 'ATP',
    surface = 'Hard',
    indoor = false,
    bestOf = 3,
    homeB2b = false,
    awayB2b = false,
  } = options

  const pool = tour === 'WTA' ? 'WTA' : 'ATP'
  const bKey = `${pool}_${surface}`
  const base = { ...(SURFACE_DEFAULTS[bKey] || SURFACE_DEFAULTS[`${pool}_Hard`]), ...(surfaceBaselines?.[bKey] || {}) }
  const baseHold = clamp(base.hold_pct + (indoor ? (base.indoor_hold_boost || 0) : 0), 0.55, 0.88)
  const baseHoldLogit = logit(baseHold)
  const baseSpw = base.spw + (indoor ? 0.011 : 0)

  const hHold = (home?.hold_pct ?? base.hold_pct * 100) / 100
  const aHold = (away?.hold_pct ?? base.hold_pct * 100) / 100
  const hBrk = (home?.break_pct ?? (1 - base.hold_pct) * 100) / 100
  const aBrk = (away?.break_pct ?? (1 - base.hold_pct) * 100) / 100
  const hSpw = (home?.spw ?? base.spw * 100) / 100
  const aSpw = (away?.spw ?? base.spw * 100) / 100
  const hRpw = (home?.rpw ?? (1 - base.spw) * 100) / 100
  const aRpw = (away?.rpw ?? (1 - base.spw) * 100) / 100

  let pHaHb = logOddsBlend(hHold, 1 - aBrk, base.hold_pct)
  let pHbHb = logOddsBlend(aHold, 1 - hBrk, base.hold_pct)
  if (indoor) {
    const shift = baseHoldLogit - logit(base.hold_pct)
    pHaHb = sigmoid(logit(pHaHb) + shift)
    pHbHb = sigmoid(logit(pHbHb) + shift)
  }
  const pSpwA = logOddsBlend(hSpw, 1 - aRpw, baseSpw)
  const pSpwB = logOddsBlend(aSpw, 1 - hRpw, baseSpw)
  const holdAPace = 0.55 * pHaHb + 0.45 * probHoldFromSpw(pSpwA)
  const holdBPace = 0.55 * pHbHb + 0.45 * probHoldFromSpw(pSpwB)

  const hlOff = pool === 'WTA' ? -0.20 : -0.05
  const avgHoldLogit = 0.85 * (0.5 * (logit(holdAPace) + logit(holdBPace))) + 0.15 * baseHoldLogit + hlOff

  const surfEloKey = surface === 'Clay' ? 'elo_clay' : (surface === 'Grass' ? 'elo_grass' : 'elo_hard')
  const hMp = home?.matches_played ?? 0
  const aMp = away?.matches_played ?? 0
  const hEloAll = hMp >= 3 ? (home?.elo ?? 1500) : (!home?.rank_official ? 1370 : Math.max(1350, 1780 - 95 * Math.log2(Math.max(1, home.rank_official))))
  const aEloAll = aMp >= 3 ? (away?.elo ?? 1500) : (!away?.rank_official ? 1370 : Math.max(1350, 1780 - 95 * Math.log2(Math.max(1, away.rank_official))))
  const hEloSurf = hMp >= 3 ? (home?.[surfEloKey] ?? hEloAll) : hEloAll
  const aEloSurf = aMp >= 3 ? (away?.[surfEloKey] ?? aEloAll) : aEloAll
  const eloAllD = (hEloAll - aEloAll) / 400.0
  const eloSurfD = (hEloSurf - aEloSurf) / 400.0
  const hbDiff = logit(holdAPace) - logit(holdBPace)
  const gmD = (home?.game_margin_per_set ?? 0) - (away?.game_margin_per_set ?? 0)
  const rkH = Math.log2(Math.max(1, home?.rank_official || 320))
  const rkA = Math.log2(Math.max(1, away?.rank_official || 320))
  const rkD = rkA - rkH

  let fatAdj = 0
  if (homeB2b && !awayB2b) fatAdj -= 0.05
  else if (awayB2b && !homeB2b) fatAdj += 0.05

  const matchSkill = pool === 'ATP'
    ? (0.50 * eloAllD + 0.55 * eloSurfD + 0.18 * hbDiff + 0.18 * gmD + 0.12 * rkD + fatAdj)
    : (0.90 * eloAllD + 0.45 * eloSurfD + 0.05 * hbDiff + 0.32 * gmD + 0.08 * rkD + fatAdj)
  const dhScale = pool === 'ATP' ? 0.58 : 0.53
  const setMom = pool === 'ATP' ? 0.39 : 0.40
  const deltaH = clamp(dhScale * matchSkill, -1.85, 1.85)
  const sigF = 0
  const s1DiffLogit = 0.12 * (logit((home?.s1_win_pct ?? 50) / 100) - logit((away?.s1_win_pct ?? 50) / 100))

  const setsToWin = bestOf === 5 ? 3 : 2
  const maxSets = 2 * setsToWin - 1
  const tgMax = 13 * maxSets + 1
  const dgOff = 6 * maxSets
  const dgSize = 2 * dgOff + 1
  const aggJoint = new Float64Array(tgMax * dgSize)
  const aggScores = {}
  const aggS1Match = { 'H/H': 0, 'A/A': 0, 'H/A': 0, 'A/H': 0 }
  const aggS1Map = new Map()
  let pTbYes = 0

  const buildSetPmf = (dU) => {
    const ha = sigmoid(avgHoldLogit + 0.5 * dU)
    const hb = sigmoid(avgHoldLogit - 0.5 * dU)
    const sa = spwFromHold(ha)
    const sb = spwFromHold(hb)
    return solveSetDist(ha, hb, 0.5 * (probTbWin(sa, sb, true) + probTbWin(sa, sb, false)))
  }

  const quadPts = sigF > 1e-6 ? GH5_NODES.map((n, idx) => [n, GH5_WEIGHTS[idx]]) : [[0, 1]]
  for (const [node, w] of quadPts) {
    const du = deltaH + sigF * node
    const setPmf = buildSetPmf(du)
    const setLeadAPmf = buildSetPmf(du + setMom)
    const setLeadBPmf = buildSetPmf(du - setMom)
    const s1Pmf = Math.abs(s1DiffLogit) > 0.01 ? buildSetPmf(du + s1DiffLogit) : setPmf

    for (const [ga, gb, pr] of s1Pmf) {
      const k = `${ga}:${gb}`
      aggS1Map.set(k, (aggS1Map.get(k) || 0) + w * pr)
    }

    const splitItems = (pmf) => {
      const wi = pmf.filter(([ga, gb]) => ga > gb).map(([ga, gb, pr]) => [ga + gb, ga - gb, pr, (ga + gb === 13) ? 1 : 0])
      const li = pmf.filter(([ga, gb]) => gb > ga).map(([ga, gb, pr]) => [ga + gb, ga - gb, pr, (ga + gb === 13) ? 1 : 0])
      return {
        wi,
        li,
        pNtbW: wi.filter(x => !x[3]).reduce((a, b) => a + b[2], 0),
        pNtbL: li.filter(x => !x[3]).reduce((a, b) => a + b[2], 0),
      }
    }

    const s1Sp = splitItems(s1Pmf)
    const snSp = splitItems(setPmf)
    const laSp = splitItems(setLeadAPmf)
    const lbSp = splitItems(setLeadBPmf)

    let grids = new Map()
    const g1h = new Float64Array(tgMax * dgSize)
    const g1a = new Float64Array(tgMax * dgSize)
    let ntb = new Map()
    for (const [tg, dg, pr] of s1Sp.wi) g1h[tg * dgSize + (dg + dgOff)] += pr
    for (const [tg, dg, pr] of s1Sp.li) g1a[tg * dgSize + (dg + dgOff)] += pr
    grids.set('1:0:1', g1h)
    grids.set('0:1:0', g1a)
    ntb.set('1:0', s1Sp.pNtbW)
    ntb.set('0:1', s1Sp.pNtbL)

    let pNoTb = 0

    const convolveStep = (src, items) => {
      const dst = new Float64Array(tgMax * dgSize)
      for (const [tg, dg, pr] of items) {
        if (pr <= 1e-11) continue
        const tLim = tgMax - tg
        for (let t = 0; t < tLim; t++) {
          const sRow = t * dgSize
          const dRow = (t + tg) * dgSize
          const d0 = Math.max(0, -dg)
          const d1 = Math.min(dgSize, dgSize - dg)
          for (let d = d0; d < d1; d++) {
            const v = src[sRow + d]
            if (v > 0) dst[dRow + d + dg] += pr * v
          }
        }
      }
      return dst
    }

    for (let step = 2; step <= maxSets; step++) {
      const nxt = new Map()
      for (const [k, grid] of grids.entries()) {
        const [sa, sb, s1won] = k.split(':').map(Number)
        const curSp = sa > sb ? laSp : (sb > sa ? lbSp : snSp)
        const gw = convolveStep(grid, curSp.wi)
        if (sa + 1 === setsToWin) {
          let mass = 0
          for (let q = 0; q < gw.length; q++) {
            mass += gw[q]
            aggJoint[q] += w * gw[q]
          }
          const sk = `${sa + 1}-${sb}`
          aggScores[sk] = (aggScores[sk] || 0) + w * mass
          aggS1Match[s1won ? 'H/H' : 'A/H'] += w * mass
        } else {
          const nk = `${sa + 1}:${sb}:${s1won}`
          const ex = nxt.get(nk)
          if (ex) for (let q = 0; q < ex.length; q++) ex[q] += gw[q]
          else nxt.set(nk, gw)
        }
        const gl = convolveStep(grid, curSp.li)
        if (sb + 1 === setsToWin) {
          let mass = 0
          for (let q = 0; q < gl.length; q++) {
            mass += gl[q]
            aggJoint[q] += w * gl[q]
          }
          const sk = `${sa}-${sb + 1}`
          aggScores[sk] = (aggScores[sk] || 0) + w * mass
          aggS1Match[s1won ? 'H/A' : 'A/A'] += w * mass
        } else {
          const nk = `${sa}:${sb + 1}:${s1won}`
          const ex = nxt.get(nk)
          if (ex) for (let q = 0; q < ex.length; q++) ex[q] += gl[q]
          else nxt.set(nk, gl)
        }
      }
      const nxtNtb = new Map()
      for (const [k, pnt] of ntb.entries()) {
        const [sa, sb] = k.split(':').map(Number)
        const curSp = sa > sb ? laSp : (sb > sa ? lbSp : snSp)
        if (sa + 1 === setsToWin) pNoTb += pnt * curSp.pNtbW
        else nxtNtb.set(`${sa + 1}:${sb}`, (nxtNtb.get(`${sa + 1}:${sb}`) || 0) + pnt * curSp.pNtbW)
        if (sb + 1 === setsToWin) pNoTb += pnt * curSp.pNtbL
        else nxtNtb.set(`${sa}:${sb + 1}`, (nxtNtb.get(`${sa}:${sb + 1}`) || 0) + pnt * curSp.pNtbL)
      }
      grids = nxt
      ntb = nxtNtb
    }
    pTbYes += w * clamp(1 - pNoTb, 0, 1)
  }

  let totMass = 0
  for (let q = 0; q < aggJoint.length; q++) totMass += aggJoint[q]
  const invMass = totMass > 0 ? 1 / totMass : 1
  const tgMargin = new Float64Array(tgMax)
  const dgMargin = new Float64Array(dgSize)
  let expGames = 0, expGdiff = 0
  for (let t = 0; t < tgMax; t++) {
    let rowSum = 0
    for (let d = 0; d < dgSize; d++) {
      const p = aggJoint[t * dgSize + d] * invMass
      rowSum += p
      dgMargin[d] += p
    }
    tgMargin[t] = rowSum
    expGames += t * rowSum
  }
  for (let d = 0; d < dgSize; d++) expGdiff += (d - dgOff) * dgMargin[d]

  const scNorm = Object.values(aggScores).reduce((a, b) => a + b, 0) || 1
  const scoreProbs = {}
  for (const [k, v] of Object.entries(aggScores)) scoreProbs[k] = v / scNorm

  const pHomeWin = bestOf === 5
    ? (scoreProbs['3-0'] || 0) + (scoreProbs['3-1'] || 0) + (scoreProbs['3-2'] || 0)
    : (scoreProbs['2-0'] || 0) + (scoreProbs['2-1'] || 0)

  const gameLines = bestOf === 5 ? BO5_GAME_LINES : BO3_GAME_LINES
  const totalGamesOu = {}
  for (const ls of gameLines) {
    const cut = Math.floor(Number(ls))
    let under = 0
    for (let t = 0; t <= Math.min(tgMax - 1, cut); t++) under += tgMargin[t]
    totalGamesOu[ls] = { over: clamp(1 - under, 0, 1), under: clamp(under, 0, 1) }
  }

  const hcpSpreads = bestOf === 5 ? GAME_HCP_SPREADS_BO5 : GAME_HCP_SPREADS_BO3
  const gameHandicaps = {}
  for (const sp of hcpSpreads) {
    let hc = 0
    for (let d = 0; d < dgSize; d++) {
      if ((d - dgOff) + sp > 0) hc += dgMargin[d]
    }
    const key = `home_${sp >= 0 ? '+' : ''}${sp.toFixed(1)}`
    gameHandicaps[key] = { home_cover: hc, away_cover: 1 - hc, line: sp }
  }

  const playerGamesOu = { home: {}, away: {} }
  for (const ls of PLAYER_GAMES_LINES) {
    const lv = Number(ls)
    let oh = 0, oa = 0
    for (let t = 0; t < tgMax; t++) {
      for (let d = 0; d < dgSize; d++) {
        const p = aggJoint[t * dgSize + d] * invMass
        if (0.5 * (t + (d - dgOff)) > lv) oh += p
        if (0.5 * (t - (d - dgOff)) > lv) oa += p
      }
    }
    playerGamesOu.home[ls] = { over: oh, under: 1 - oh }
    playerGamesOu.away[ls] = { over: oa, under: 1 - oa }
  }

  let pS1Home = 0, expS1G = 0, pS1Tb = 0
  const s1TotalsOu = {}
  for (const ls of S1_GAME_LINES) s1TotalsOu[ls] = { over: 0, under: 0 }
  for (const [k, pr] of aggS1Map.entries()) {
    const [ga, gb] = k.split(':').map(Number)
    if (ga > gb) pS1Home += pr
    expS1G += (ga + gb) * pr
    if (ga + gb === 13) pS1Tb += pr
    for (const ls of S1_GAME_LINES) {
      if (ga + gb > Number(ls)) s1TotalsOu[ls].over += pr
      else s1TotalsOu[ls].under += pr
    }
  }

  const setHandicaps = bestOf === 5
    ? {
        'home_-1.5': { home_cover: (scoreProbs['3-0'] || 0) + (scoreProbs['3-1'] || 0), away_cover: 1 - ((scoreProbs['3-0'] || 0) + (scoreProbs['3-1'] || 0)), line: -1.5 },
        'home_+1.5': { home_cover: 1 - ((scoreProbs['0-3'] || 0) + (scoreProbs['1-3'] || 0)), away_cover: (scoreProbs['0-3'] || 0) + (scoreProbs['1-3'] || 0), line: 1.5 },
      }
    : {
        'home_-1.5': { home_cover: scoreProbs['2-0'] || 0, away_cover: 1 - (scoreProbs['2-0'] || 0), line: -1.5 },
        'home_+1.5': { home_cover: 1 - (scoreProbs['0-2'] || 0), away_cover: scoreProbs['0-2'] || 0, line: 1.5 },
      }

  const totalSetsOu = bestOf === 5
    ? { '3.5': { over: 1 - ((scoreProbs['3-0'] || 0) + (scoreProbs['0-3'] || 0)), under: (scoreProbs['3-0'] || 0) + (scoreProbs['0-3'] || 0) } }
    : { '2.5': { over: (scoreProbs['2-1'] || 0) + (scoreProbs['1-2'] || 0), under: (scoreProbs['2-0'] || 0) + (scoreProbs['0-2'] || 0) } }

  return {
    p_home_win: pHomeWin,
    p_away_win: 1 - pHomeWin,
    fair_odds_home: 1 / Math.max(pHomeWin, 1e-4),
    fair_odds_away: 1 / Math.max(1 - pHomeWin, 1e-4),
    p_s1_home: pS1Home,
    p_s1_away: 1 - pS1Home,
    score_probs: scoreProbs,
    total_sets_ou: totalSetsOu,
    set_handicaps: setHandicaps,
    total_games_ou: totalGamesOu,
    game_handicaps: gameHandicaps,
    player_games_ou: playerGamesOu,
    s1_totals_ou: s1TotalsOu,
    s1_match: {
      'H/H': aggS1Match['H/H'] / scNorm,
      'A/A': aggS1Match['A/A'] / scNorm,
      'H/A': aggS1Match['H/A'] / scNorm,
      'A/H': aggS1Match['A/H'] / scNorm,
    },
    p_tiebreak_yes: pTbYes,
    p_s1_tiebreak_yes: pS1Tb,
    expected_games: expGames,
    expected_game_diff: expGdiff,
    expected_home_games: 0.5 * (expGames + expGdiff),
    expected_away_games: 0.5 * (expGames - expGdiff),
    expected_s1_games: expS1G,
  }
}
