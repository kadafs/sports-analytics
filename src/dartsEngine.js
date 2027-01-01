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

const HIGH_OUT_BASE_HAZARDS = {
  '99.5': 0.11845,
  '100.5': 0.10662,
  '110.5': 0.07471,
  '120.5': 0.04847,
  '130.5': 0.02601,
  '140.5': 0.01882,
  '150.5': 0.01074,
  '160.5': 0.00593,
  '169.5': 0.00234,
}

export function computePlayerCheckoutHazards(player, tour = DEFAULT_TOUR) {
  const t3da = tour.three_da ?? DEFAULT_TOUR.three_da
  const tCoe = tour.coe ?? DEFAULT_TOUR.coe
  const p3da = 0.65 * (player.three_da ?? t3da) + 0.35 * (player.three_da_recent ?? player.three_da ?? t3da)
  const pCoe = 0.70 * ((player.coe_pct ?? 36.5) / 100) + 0.30 * ((player.coe_recent_pct ?? player.coe_pct ?? 36.5) / 100)
  const mult = clamp(Math.exp(0.015 * (p3da - t3da) + 1.40 * (pCoe - tCoe)), 0.72, 1.38)
  const out = {}
  for (const [k, v] of Object.entries(HIGH_OUT_BASE_HAZARDS)) out[k] = v * mult
  return out
}

function build180Ou(legsDist, lambdaPerLeg, minLine = 0.5, maxLine = 34.5) {
  const max180 = 65
  const pmf = new Float64Array(max180 + 1)
  let expVal = 0
  for (const [totLegs, pL] of legsDist.entries()) {
    expVal += totLegs * lambdaPerLeg * pL
    const lam = Math.max(0.02, lambdaPerLeg * totLegs)
    let term = Math.exp(-lam)
    for (let k = 0; k <= max180; k++) {
      pmf[k] += pL * term
      term *= lam / (k + 1)
    }
  }
  const center = Math.max(1, Math.min(31, Math.round(expVal)))
  const loX = Math.max(0, center - 3)
  const hiX = Math.min(35, Math.max(loX + 6, center + 4))
  const ou = {}
  for (let x = loX; x < hiX; x++) {
    const half = x + 0.5
    if (half < minLine || half > maxLine) continue
    let pUnder = 0
    for (let k = 0; k <= x; k++) pUnder += pmf[k]
    ou[half.toFixed(1)] = { over: 1 - pUnder, under: pUnder }
  }
  return ou
}

function poissonPmfArray(lam, maxK) {
  const out = new Float64Array(maxK)
  let term = Math.exp(-lam)
  for (let k = 0; k < maxK; k++) {
    out[k] = term
    term *= lam / (k + 1)
  }
  return out
}

function buildMost180s(legsDist, rateH, rateA) {
  const maxK = 24
  let pHome = 0
  let pDraw = 0
  for (const [totLegs, pL] of legsDist.entries()) {
    const pmfH = poissonPmfArray(Math.max(0.02, rateH * totLegs), maxK)
    const pmfA = poissonPmfArray(Math.max(0.02, rateA * totLegs), maxK)
    let cdfABelow = 0
    for (let k = 0; k < maxK; k++) {
      pDraw += pL * pmfH[k] * pmfA[k]
      pHome += pL * pmfH[k] * cdfABelow
      cdfABelow += pmfA[k]
    }
  }
  const pAway = Math.max(0, 1 - pHome - pDraw)
  const denom = Math.max(1e-9, pHome + pAway)
  return {
    home: pHome,
    draw: pDraw,
    away: pAway,
    home_dnb: pHome / denom,
    away_dnb: pAway / denom,
  }
}

function estimateExpectedHighOut(hoOu) {
  const p100 = hoOu['99.5'].over
  const p110 = hoOu['110.5'].over
  const p120 = hoOu['120.5'].over
  const p130 = hoOu['130.5'].over
  const p140 = hoOu['140.5'].over
  const p150 = hoOu['150.5'].over
  const p160 = hoOu['160.5'].over
  const p170 = hoOu['169.5'].over
  return (
    (1 - p100) * 75.5 +
    Math.max(0, p100 - p110) * 104.5 +
    Math.max(0, p110 - p120) * 115.5 +
    Math.max(0, p120 - p130) * 125.5 +
    Math.max(0, p130 - p140) * 135.5 +
    Math.max(0, p140 - p150) * 145.5 +
    Math.max(0, p150 - p160) * 155.5 +
    Math.max(0, p160 - p170) * 164.0 +
    p170 * 170.0
  )
}

function binomialPmf(n, p, maxK) {
  const pmf = new Float64Array(maxK + 1)
  if (n <= 0 || p <= 0) {
    pmf[0] = 1.0
    return pmf
  }
  if (p >= 1) {
    pmf[Math.min(n, maxK)] = 1.0
    return pmf
  }
  const q = 1.0 - p
  let cur = Math.pow(q, n)
  pmf[0] = cur
  const ratio = p / q
  const limit = Math.min(n, maxK)
  for (let k = 0; k < limit; k++) {
    cur = (cur * (n - k) / (k + 1)) * ratio
    pmf[k + 1] = cur
  }
  return pmf
}

function buildCo100Ou(wonPairs, lh, la) {
  const ph = 1.0 - Math.exp(-Math.max(0, lh))
  const pa = 1.0 - Math.exp(-Math.max(0, la))
  const maxK = 14
  const pmfTot = new Float64Array(maxK + 1)
  const pmfH = new Float64Array(maxK + 1)
  const pmfA = new Float64Array(maxK + 1)
  let expTot = 0
  const cacheH = new Map()
  const cacheA = new Map()

  const getBh = (n) => {
    if (!cacheH.has(n)) cacheH.set(n, binomialPmf(n, ph, maxK))
    return cacheH.get(n)
  }
  const getBa = (n) => {
    if (!cacheA.has(n)) cacheA.set(n, binomialPmf(n, pa, maxK))
    return cacheA.get(n)
  }

  for (const [hw, aw, pr] of wonPairs) {
    if (pr <= 0) continue
    expTot += pr * (ph * hw + pa * aw)
    const totInt = Math.round(hw + aw)
    const h0 = Math.min(totInt, Math.floor(hw))
    const frac = hw - h0
    const splits = [[h0, Math.max(0, totInt - h0), 1.0 - frac]]
    if (frac > 1e-6 && h0 + 1 <= totInt) {
      splits.push([h0 + 1, Math.max(0, totInt - (h0 + 1)), frac])
    }
    for (const [ih, ia, ws] of splits) {
      const w = pr * ws
      if (w <= 0) continue
      const bh = getBh(ih)
      const ba = getBa(ia)
      for (let k = 0; k <= maxK; k++) {
        pmfH[k] += w * bh[k]
        pmfA[k] += w * ba[k]
      }
      for (let i = 0; i <= maxK; i++) {
        const bi = bh[i]
        if (bi <= 1e-12) continue
        for (let j = 0; j <= maxK - i; j++) {
          pmfTot[i + j] += w * bi * ba[j]
        }
      }
    }
  }

  const extractOu = (pmf, lines) => {
    const out = {}
    for (const line of lines) {
      const cutoff = Math.floor(line)
      let pUnder = 0
      for (let k = 0; k <= cutoff; k++) pUnder += pmf[k]
      const pOver = clamp(1.0 - pUnder, 0, 1)
      out[line.toFixed(1)] = { over: pOver, under: 1.0 - pOver }
    }
    return out
  }

  const hiIdx = Math.max(3, Math.min(8, Math.round(expTot) + 3))
  const totLines = []
  for (let x = 0; x <= hiIdx; x++) totLines.push(x + 0.5)
  const playerLines = [0.5, 1.5, 2.5, 3.5]

  return {
    expectedCo100Plus: expTot,
    co100PlusOu: extractOu(pmfTot, totLines),
    homeCo100PlusOu: extractOu(pmfH, playerLines),
    awayCo100PlusOu: extractOu(pmfA, playerLines),
  }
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

  const h180Leg = 0.85 * (home.r180_per_leg ?? 0.23) + 0.15 * (home.r180_per_leg_recent ?? home.r180_per_leg ?? 0.23)
  const a180Leg = 0.85 * (away.r180_per_leg ?? 0.23) + 0.15 * (away.r180_per_leg_recent ?? away.r180_per_leg ?? 0.23)
  const rateH = 0.72 * h180Leg + 0.28 * ((home.r180_per_visit ?? 0.044) * 5.25)
  const rateA = 0.72 * a180Leg + 0.28 * ((away.r180_per_visit ?? 0.044) * 5.25)
  const exp180s = (rateH + rateA) * expLegs
  const total180sOu = build180Ou(legsDist, rateH + rateA, 2.5, 34.5)
  const home180sOu = build180Ou(legsDist, rateH, 0.5, 18.5)
  const away180sOu = build180Ou(legsDist, rateA, 0.5, 18.5)
  const most180s = buildMost180s(legsDist, rateH, rateA)

  const hzH = computePlayerCheckoutHazards(home, tour)
  const hzA = computePlayerCheckoutHazards(away, tour)
  const legShareHome = 0.5 * (legProbs.p_home_hold + legProbs.p_home_break)
  const wonPairs = (formatType === 'legs' || !exactLegsDist)
    ? [...mixed.entries()].map(([k, pr]) => {
        const [hl, al] = k.split('-').map(Number)
        return [hl, al, pr]
      })
    : [...legsDist.entries()].map(([tot, pr]) => [legShareHome * tot, (1 - legShareHome) * tot, pr])

  const highOutOu = {}
  const homeHighOutOu = {}
  const awayHighOutOu = {}
  for (const [lk, baseV] of Object.entries(HIGH_OUT_BASE_HAZARDS)) {
    const lh = hzH[lk] ?? baseV
    const la = hzA[lk] ?? baseV
    let pm = 0
    for (const [hw, aw, pr] of wonPairs) pm += pr * (1 - Math.exp(-lh * hw - la * aw))
    highOutOu[lk] = { over: pm, under: 1 - pm }
    if (lk === '99.5' || lk === '100.5' || lk === '110.5' || lk === '120.5') {
      let ph = 0
      let pa = 0
      for (const [hw, aw, pr] of wonPairs) {
        ph += pr * (1 - Math.exp(-lh * hw))
        pa += pr * (1 - Math.exp(-la * aw))
      }
      homeHighOutOu[lk] = { over: ph, under: 1 - ph }
      awayHighOutOu[lk] = { over: pa, under: 1 - pa }
    }
  }

  const { expectedCo100Plus, co100PlusOu, homeCo100PlusOu, awayCo100PlusOu } = buildCo100Ou(
    wonPairs,
    hzH['99.5'] ?? HIGH_OUT_BASE_HAZARDS['99.5'],
    hzA['99.5'] ?? HIGH_OUT_BASE_HAZARDS['99.5']
  )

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
    expected_180s_home: rateH * expLegs,
    expected_180s_away: rateA * expLegs,
    total_180s_ou: total180sOu,
    home_180s_ou: home180sOu,
    away_180s_ou: away180sOu,
    most_180s: most180s,
    expected_high_out: estimateExpectedHighOut(highOutOu),
    high_out_ou: highOutOu,
    home_high_out_ou: homeHighOutOu,
    away_high_out_ou: awayHighOutOu,
    expected_co_100_plus: expectedCo100Plus,
    co_100_plus_ou: co100PlusOu,
    home_co_100_plus_ou: homeCo100PlusOu,
    away_co_100_plus_ou: awayCo100PlusOu,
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

export function lookupOuProb(ouMap, line) {
  if (!ouMap) return null
  const target = Number(line)
  if (!Number.isFinite(target)) return null
  const pts = Object.entries(ouMap)
    .filter(([, v]) => v && v.over != null)
    .map(([k, v]) => [Number(k), Number(v.over)])
    .filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v))
    .sort((a, b) => a[0] - b[0])
  if (!pts.length) return null
  for (const [k, ov] of pts) {
    if (Math.abs(k - target) < 1e-6) {
      const c = clamp(ov, 0.005, 0.995)
      return { over: c, under: 1 - c }
    }
  }
  if (target < pts[0][0]) {
    if (pts.length >= 2) {
      const [x0, y0] = pts[0], [x1, y1] = pts[1]
      const est = clamp(y0 + ((y1 - y0) / Math.max(1e-6, x1 - x0)) * (target - x0), 0.01, 0.99)
      return { over: est, under: 1 - est }
    }
    return { over: pts[0][1], under: 1 - pts[0][1] }
  }
  if (target > pts[pts.length - 1][0]) {
    if (pts.length >= 2) {
      const [x0, y0] = pts[pts.length - 2], [x1, y1] = pts[pts.length - 1]
      const est = clamp(y1 + ((y1 - y0) / Math.max(1e-6, x1 - x0)) * (target - x1), 0.01, 0.99)
      return { over: est, under: 1 - est }
    }
    return { over: pts[pts.length - 1][1], under: 1 - pts[pts.length - 1][1] }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]
    if (x0 <= target && target <= x1) {
      const t = (target - x0) / Math.max(1e-6, x1 - x0)
      const est = clamp(y0 + t * (y1 - y0), 0.005, 0.995)
      return { over: est, under: 1 - est }
    }
  }
  return null
}

export function lookupHcpProb(hcpMap, homeLine) {
  if (!hcpMap) return null
  const target = Number(homeLine)
  if (!Number.isFinite(target)) return null
  const pts = Object.values(hcpMap)
    .filter(v => v && v.line != null && v.home_cover != null)
    .map(v => [Number(v.line), Number(v.home_cover)])
    .filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v))
    .sort((a, b) => a[0] - b[0])
  if (!pts.length) return null
  for (const [k, hc] of pts) {
    if (Math.abs(k - target) < 1e-6) {
      const c = clamp(hc, 0.005, 0.995)
      return { line: target, home_cover: c, away_cover: 1 - c }
    }
  }
  if (target < pts[0][0]) {
    if (pts.length >= 2) {
      const [x0, y0] = pts[0], [x1, y1] = pts[1]
      const est = clamp(y0 + ((y1 - y0) / Math.max(1e-6, x1 - x0)) * (target - x0), 0.01, 0.99)
      return { line: target, home_cover: est, away_cover: 1 - est }
    }
    return { line: target, home_cover: pts[0][1], away_cover: 1 - pts[0][1] }
  }
  if (target > pts[pts.length - 1][0]) {
    if (pts.length >= 2) {
      const [x0, y0] = pts[pts.length - 2], [x1, y1] = pts[pts.length - 1]
      const est = clamp(y1 + ((y1 - y0) / Math.max(1e-6, x1 - x0)) * (target - x1), 0.01, 0.99)
      return { line: target, home_cover: est, away_cover: 1 - est }
    }
    return { line: target, home_cover: pts[pts.length - 1][1], away_cover: 1 - pts[pts.length - 1][1] }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]
    if (x0 <= target && target <= x1) {
      const t = (target - x0) / Math.max(1e-6, x1 - x0)
      const est = clamp(y0 + t * (y1 - y0), 0.005, 0.995)
      return { line: target, home_cover: est, away_cover: 1 - est }
    }
  }
  return null
}

export function pickBalancedOu(ouMap) {
  if (!ouMap) return null
  const entries = Object.entries(ouMap).filter(([, v]) => v && v.over != null)
  if (!entries.length) return null
  entries.sort((a, b) => Math.abs(a[1].over - 0.5) - Math.abs(b[1].over - 0.5))
  const [line, obj] = entries[0]
  return { line, over: obj.over, under: obj.under }
}

export function pickBalancedHcp(hcpMap) {
  if (!hcpMap) return null
  const entries = Object.values(hcpMap).filter(v => v && v.line != null && v.home_cover != null)
  if (!entries.length) return null
  entries.sort((a, b) => Math.abs(a.home_cover - 0.5) - Math.abs(b.home_cover - 0.5))
  return entries[0]
}

export function pickTeamTotalDisplay(teamOuMap, fairLines = null, marketTotal = null, marketSpread = null) {
  const impH = fairLines?.tt_home_implied
  const impA = fairLines?.tt_away_implied
  if (impH?.line != null && impA?.line != null) {
    return { mode: 'Imp', home: impH, away: impA }
  }
  if (marketTotal != null && marketSpread != null && teamOuMap) {
    const hVal = Math.round(0.5 * (Number(marketTotal) - Number(marketSpread)) * 2) / 2
    const aVal = Math.round(0.5 * (Number(marketTotal) + Number(marketSpread)) * 2) / 2
    const hP = lookupOuProb(teamOuMap.home, hVal)
    const aP = lookupOuProb(teamOuMap.away, aVal)
    if (hP && aP) {
      return {
        mode: 'Imp',
        home: { line: hVal.toFixed(1), ...hP },
        away: { line: aVal.toFixed(1), ...aP },
      }
    }
  }
  const fH = fairLines?.tt_home && fairLines?.tt_home_probs
    ? { line: fairLines.tt_home, ...fairLines.tt_home_probs }
    : pickBalancedOu(teamOuMap?.home)
  const fA = fairLines?.tt_away && fairLines?.tt_away_probs
    ? { line: fairLines.tt_away, ...fairLines.tt_away_probs }
    : pickBalancedOu(teamOuMap?.away)
  if (!fH && !fA) return null
  return { mode: 'Fair', home: fH, away: fA }
}
