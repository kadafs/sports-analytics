/**
 * Client-side Darts Top-Down DP & Sportsbook EV Calculator.
 * Mirrors ncaa-api/darts/top_down_darts.py mathematically so the web UI
 * computes exact fair odds, Total Legs O/U, Handicaps, and Total 180s O/U live.
 */

const DEFAULT_TOUR = {
  three_da: 91.5,
  fir9: 99.0,
  coe: 0.365,
  hold_pct: 0.62,
  break_pct: 0.38,
  r180_per_leg: 0.23,
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function logit(p) {
  const cp = clamp(p, 0.001, 0.999)
  return Math.log(cp / (1 - cp))
}

function sigmoid(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x))
  const ex = Math.exp(x)
  return ex / (1 + ex)
}

export function logOddsBlend(rateA, rateAllowB, leagueRate) {
  const ra = clamp(rateA, 0.001, 0.999)
  const rb = clamp(rateAllowB, 0.001, 0.999)
  const rl = clamp(leagueRate, 0.001, 0.999)
  const oa = ra / (1 - ra)
  const ob = rb / (1 - rb)
  const ol = rl / (1 - rl)
  const combined = (oa * ob) / ol
  return combined / (1 + combined)
}

export function computeCompositeSkill(player, tour = DEFAULT_TOUR) {
  const t3da = tour.three_da ?? DEFAULT_TOUR.three_da
  const tfir9 = tour.fir9 ?? DEFAULT_TOUR.fir9
  const tourGap = tfir9 - t3da

  const threeDaRec = player.three_da_recent ?? player.three_da
  const fir9Rec = player.fir9_recent ?? player.fir9
  const blend3da = 0.65 * player.three_da + 0.35 * threeDaRec
  const blendFir9Eq = 0.70 * player.fir9 + 0.30 * fir9Rec - tourGap
  const elo3da = t3da + ((player.elo ?? 1500) - 1500) / 29.0
  return 0.60 * blend3da + 0.22 * blendFir9Eq + 0.18 * elo3da
}

export function estimateMatchupLegProbs(home, away, tour = DEFAULT_TOUR) {
  const lHold = tour.hold_pct ?? DEFAULT_TOUR.hold_pct
  const baseHoldLogit = logit(lHold)

  const hHold = (home.hold_pct ?? 62) / 100
  const hHoldRec = (home.hold_recent_pct ?? home.hold_pct ?? 62) / 100
  const aHold = (away.hold_pct ?? 62) / 100
  const aHoldRec = (away.hold_recent_pct ?? away.hold_pct ?? 62) / 100

  const hBrk = (home.break_pct ?? 38) / 100
  const hBrkRec = (home.break_recent_pct ?? home.break_pct ?? 38) / 100
  const aBrk = (away.break_pct ?? 38) / 100
  const aBrkRec = (away.break_recent_pct ?? away.break_pct ?? 38) / 100

  const hHoldBlend = 0.72 * hHold + 0.28 * hHoldRec
  const aHoldBlend = 0.72 * aHold + 0.28 * aHoldRec
  const hBrkBlend = 0.72 * hBrk + 0.28 * hBrkRec
  const aBrkBlend = 0.72 * aBrk + 0.28 * aBrkRec

  const pHHoldHb = logOddsBlend(hHoldBlend, 1 - aBrkBlend, lHold)
  const pAHoldHb = logOddsBlend(aHoldBlend, 1 - hBrkBlend, lHold)

  const sHome = computeCompositeSkill(home, tour)
  const sAway = computeCompositeSkill(away, tour)
  const coeH = 0.70 * ((home.coe_pct ?? 36.5) / 100) + 0.30 * ((home.coe_recent_pct ?? home.coe_pct ?? 36.5) / 100)
  const coeA = 0.70 * ((away.coe_pct ?? 36.5) / 100) + 0.30 * ((away.coe_recent_pct ?? away.coe_pct ?? 36.5) / 100)

  const skillDiff = sHome - sAway
  const coeDiff = coeH - coeA

  const pHHoldSkill = sigmoid(baseHoldLogit + 0.088 * skillDiff + 0.70 * coeDiff)
  const pAHoldSkill = sigmoid(baseHoldLogit - 0.088 * skillDiff - 0.70 * coeDiff)

  const pHomeHold = sigmoid(0.62 * logit(pHHoldSkill) + 0.38 * logit(pHHoldHb))
  const pAwayHold = sigmoid(0.62 * logit(pAHoldSkill) + 0.38 * logit(pAHoldHb))

  return {
    p_home_hold: pHomeHold,
    p_away_hold: pAwayHold,
    p_home_break: 1 - pAwayHold,
    p_away_break: 1 - pHomeHold,
  }
}

function solveDpGivenStarter(pHomeHold, pAwayHold, raceTo, firstStarter) {
  const pHomeBreak = 1 - pAwayHold
  const dp = Array.from({ length: raceTo + 1 }, () => new Float64Array(raceTo + 1))
  dp[0][0] = 1.0
  const finals = new Map()

  for (let totalPlayed = 0; totalPlayed < 2 * raceTo; totalPlayed++) {
    const isHomeThrow = (totalPlayed % 2 === 0) === (firstStarter === 'home')
    const pHomeLeg = isHomeThrow ? pHomeHold : pHomeBreak
    const pAwayLeg = 1 - pHomeLeg

    for (let h = 0; h < Math.min(raceTo, totalPlayed + 1); h++) {
      const a = totalPlayed - h
      if (a < 0 || a >= raceTo) continue
      const prob = dp[h][a]
      if (prob <= 0) continue

      if (h + 1 === raceTo) {
        const key = `${h + 1}-${a}`
        finals.set(key, (finals.get(key) || 0) + prob * pHomeLeg)
      } else {
        dp[h + 1][a] += prob * pHomeLeg
      }

      if (a + 1 === raceTo) {
        const key = `${h}-${a + 1}`
        finals.set(key, (finals.get(key) || 0) + prob * pAwayLeg)
      } else {
        dp[h][a + 1] += prob * pAwayLeg
      }
    }
  }
  return finals
}

function splitSetLegOutcomes(finals) {
  const hw = new Map()
  const aw = new Map()
  for (const [k, prob] of finals.entries()) {
    const [hl, al] = k.split('-').map(Number)
    const tot = hl + al
    if (hl > al) hw.set(tot, (hw.get(tot) || 0) + prob)
    else aw.set(tot, (aw.get(tot) || 0) + prob)
  }
  return { hw, aw }
}

function solveSetsDpGivenStarter(pHomeHold, pAwayHold, setsRaceTo, firstMatchStarter, legsPerSet = 3) {
  const setHf = solveDpGivenStarter(pHomeHold, pAwayHold, legsPerSet, 'home')
  const setAf = solveDpGivenStarter(pHomeHold, pAwayHold, legsPerSet, 'away')
  const trans = {
    home: splitSetLegOutcomes(setHf),
    away: splitSetLegOutcomes(setAf),
  }

  let dp = new Map([['0,0,0', 1.0]])
  const finalScores = new Map()
  const finalLegs = new Map()

  for (let setIdx = 0; setIdx < 2 * setsRaceTo - 1; setIdx++) {
    const starter = setIdx % 2 === 0 ? firstMatchStarter : (firstMatchStarter === 'home' ? 'away' : 'home')
    const { hw, aw } = trans[starter]
    const nextDp = new Map()

    for (const [stateKey, prob] of dp.entries()) {
      if (prob <= 1e-12) continue
      const [hs, as_, curLegs] = stateKey.split(',').map(Number)

      for (const [lAdd, pL] of hw.entries()) {
        const nh = hs + 1
        const nl = curLegs + lAdd
        const pNew = prob * pL
        if (nh === setsRaceTo) {
          const sk = `${nh}-${as_}`
          finalScores.set(sk, (finalScores.get(sk) || 0) + pNew)
          finalLegs.set(nl, (finalLegs.get(nl) || 0) + pNew)
        } else {
          const nk = `${nh},${as_},${nl}`
          nextDp.set(nk, (nextDp.get(nk) || 0) + pNew)
        }
      }

      for (const [lAdd, pL] of aw.entries()) {
        const na = as_ + 1
        const nl = curLegs + lAdd
        const pNew = prob * pL
        if (na === setsRaceTo) {
          const sk = `${hs}-${na}`
          finalScores.set(sk, (finalScores.get(sk) || 0) + pNew)
          finalLegs.set(nl, (finalLegs.get(nl) || 0) + pNew)
        } else {
          const nk = `${hs},${na},${nl}`
          nextDp.set(nk, (nextDp.get(nk) || 0) + pNew)
        }
      }
    }
    dp = nextDp
    if (dp.size === 0) break
  }

  return { finalScores, finalLegs }
}

export function evaluateMatchup(
  home,
  away,
  raceTo = 6,
  tour = DEFAULT_TOUR,
  formatType = 'legs',
  pHomeStartsLeg1 = 0.5
) {
  const legProbs = estimateMatchupLegProbs(home, away, tour)
  let sH, sA
  let exactLegsDist = null

  if (formatType === 'sets') {
    const rH = solveSetsDpGivenStarter(legProbs.p_home_hold, legProbs.p_away_hold, raceTo, 'home')
    const rA = solveSetsDpGivenStarter(legProbs.p_home_hold, legProbs.p_away_hold, raceTo, 'away')
    sH = rH.finalScores
    sA = rA.finalScores
    exactLegsDist = new Map()
    const legKeys = new Set([...rH.finalLegs.keys(), ...rA.finalLegs.keys()])
    for (const k of legKeys) {
      exactLegsDist.set(k, pHomeStartsLeg1 * (rH.finalLegs.get(k) || 0) + (1 - pHomeStartsLeg1) * (rA.finalLegs.get(k) || 0))
    }
  } else {
    sH = solveDpGivenStarter(legProbs.p_home_hold, legProbs.p_away_hold, raceTo, 'home')
    sA = solveDpGivenStarter(legProbs.p_home_hold, legProbs.p_away_hold, raceTo, 'away')
  }

  const mixed = new Map()
  const keys = new Set([...sH.keys(), ...sA.keys()])
  for (const k of keys) {
    mixed.set(k, pHomeStartsLeg1 * (sH.get(k) || 0) + (1 - pHomeStartsLeg1) * (sA.get(k) || 0))
  }

  let pHomeWin = 0
  let expUnits = 0
  let expDiff = 0
  const unitsDist = new Map()

  for (const [k, prob] of mixed.entries()) {
    const [hs, as_] = k.split('-').map(Number)
    if (hs > as_) pHomeWin += prob
    const tot = hs + as_
    expUnits += tot * prob
    expDiff += (hs - as_) * prob
    unitsDist.set(tot, (unitsDist.get(tot) || 0) + prob)
  }

  const legsDist = exactLegsDist || unitsDist
  let expLegs = 0
  for (const [tot, p] of legsDist.entries()) expLegs += tot * p

  const pAwayWin = 1 - pHomeWin
  const totalLegsOu = {}
  for (let x = raceTo; x < 2 * raceTo - 1; x++) {
    const half = x + 0.5
    let pOver = 0
    for (const [tot, p] of unitsDist.entries()) {
      if (tot > half) pOver += p
    }
    totalLegsOu[half.toFixed(1)] = { over: pOver, under: 1 - pOver }
  }

  const handicaps = {}
  for (const line of [-3.5, -2.5, -1.5, 1.5, 2.5, 3.5]) {
    if (Math.abs(line) >= raceTo) continue
    let pCover = 0
    for (const [k, p] of mixed.entries()) {
      const [hs, as_] = k.split('-').map(Number)
      if (hs - as_ + line > 0) pCover += p
    }
    handicaps[`home_${line >= 0 ? '+' : ''}${line.toFixed(1)}`] = pCover
  }

  // Combined 180s Poisson mixture across exact leg distribution
  const rateH = 0.72 * (home.r180_per_leg ?? 0.23) + 0.28 * ((home.r180_per_visit ?? 0.044) * 5.25)
  const rateA = 0.72 * (away.r180_per_leg ?? 0.23) + 0.28 * ((away.r180_per_visit ?? 0.044) * 5.25)
  const lamPerLeg = Math.max(0.05, rateH + rateA)
  const max180 = 65
  const pmf180 = new Float64Array(max180 + 1)

  for (const [totLegs, pL] of legsDist.entries()) {
    const lam = Math.max(0.05, lamPerLeg * totLegs)
    let term = Math.exp(-lam)
    for (let k = 0; k <= max180; k++) {
      pmf180[k] += pL * term
      term *= lam / (k + 1)
    }
  }

  const exp180s = lamPerLeg * expLegs
  const center180 = Math.max(5, Math.min(31, Math.round(exp180s)))
  const total180sOu = {}
  for (let x = Math.max(2, center180 - 3); x <= Math.min(34, center180 + 3); x++) {
    const half = x + 0.5
    let pUnder = 0
    for (let k = 0; k <= x; k++) pUnder += pmf180[k]
    total180sOu[half.toFixed(1)] = { over: 1 - pUnder, under: pUnder }
  }

  const topScores = [...mixed.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([score, prob]) => ({ score, prob }))

  return {
    ...legProbs,
    format_type: formatType,
    race_to: raceTo,
    p_home_win: pHomeWin,
    p_away_win: pAwayWin,
    fair_odds_home: 1 / Math.max(pHomeWin, 1e-4),
    fair_odds_away: 1 / Math.max(pAwayWin, 1e-4),
    expected_units: expUnits,
    expected_legs: expLegs,
    expected_leg_diff: expDiff,
    total_legs_ou: totalLegsOu,
    handicaps,
    expected_180s: exp180s,
    total_180s_ou: total180sOu,
    top_scores: topScores,
  }
}

export function parseOddsToDecimal(raw) {
  if (raw == null) return null
  const s = String(raw).trim()
  if (!s) return null
  const val = Number(s)
  if (!Number.isFinite(val)) return null
  if (val >= 100) return 1 + val / 100
  if (val <= -100) return 1 + 100 / Math.abs(val)
  if (val > 1.0) return val
  return null
}

export function decimalToAmerican(dec) {
  if (!dec || dec <= 1.01) return '-10000'
  if (dec >= 2.0) return `+${Math.round((dec - 1) * 100)}`
  return `${Math.round(-100 / (dec - 1))}`
}

export function calcEvAndKelly(pModel, decOdds) {
  if (!decOdds || decOdds <= 1.0) return null
  const b = decOdds - 1
  const ev = pModel * decOdds - 1
  const implied = 1 / decOdds
  const edge = pModel - implied
  const fullKelly = b > 0 ? Math.max(0, ev / b) : 0
  const qKelly = Math.min(0.05, 0.25 * fullKelly)
  const tier = ev >= 0.04 ? 'BET' : (ev >= 0.02 ? 'LEAN' : 'PASS')
  return {
    modelProb: pModel,
    bookDecimal: decOdds,
    impliedProb: implied,
    evPct: ev * 100,
    edgePct: edge * 100,
    qKellyPct: qKelly * 100,
    tier,
  }
}
