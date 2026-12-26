// Robust cross-sectional momentum with volatility scaling and a trade band.
//
// Design choices, aimed at a hidden synthetic generator rather than any
// public sample:
// - Signal: demeaned log returns over 24h / 72h / 168h, weighted toward the
//   slower horizons. Demeaning makes the book market-neutral, so common
//   crypto beta does not dominate the Sharpe ratio.
// - Each symbol's score is divided by its own EWMA hourly volatility, so
//   quiet pools get more weight than jumpy ones for the same signal.
// - Scores are shrunk through tanh: extreme readings saturate instead of
//   concentrating the whole book in one name.
// - Rebalance once a day and only trade outside a 0.02 band, which keeps
//   turnover (and therefore fees, slippage and price impact) low; the
//   change must also survive doubled costs.
// - Gross exposure targets 0.9 with a 0.35 per-name cap, comfortably above
//   the 0.5 mean-exposure floor without maxing leverage.
// Deterministic: no clock, no randomness, no I/O. State lives in the closure.

const SYMBOLS = ['cbBTC', 'SOL', 'WETH', 'JITOSOL', 'RAY', 'WIF', 'POPCAT', 'FARTCOIN'];
const M = SYMBOLS.length;
const GRID = 1000000;
const HOUR_MS = 3600000;
const HORIZONS = [24, 72, 168];
const HORIZON_W = [0.2, 0.35, 0.45];
const GROSS_TARGET = 0.9;
const NAME_CAP = 0.35;
const BAND = 0.02;
const VOL_DECAY = 0.98;
const MAX_HISTORY = 400;

function demeanedReturns(history, horizon) {
  const out = new Array(M).fill(null);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < M; i++) {
    const arr = history[i];
    if (arr.length > horizon) {
      out[i] = Math.log(arr[arr.length - 1] / arr[arr.length - 1 - horizon]);
      sum += out[i];
      count += 1;
    }
  }
  if (count < 2) return null;
  const mean = sum / count;
  for (let i = 0; i < M; i++) {
    if (out[i] !== null) out[i] -= mean;
  }
  return out;
}

function computeScores(history, vol) {
  const score = new Array(M).fill(0);
  let usedWeight = 0;
  for (let h = 0; h < HORIZONS.length; h++) {
    const rets = demeanedReturns(history, HORIZONS[h]);
    if (rets === null) continue;
    const scale = Math.sqrt(HORIZONS[h]);
    for (let i = 0; i < M; i++) {
      if (rets[i] !== null) {
        // Standardise by horizon volatility, shrink extremes with tanh.
        const z = rets[i] / (vol[i] * scale + 1e-9);
        score[i] += HORIZON_W[h] * Math.tanh(z / 2);
      }
    }
    usedWeight += HORIZON_W[h];
  }
  if (usedWeight === 0) return null;
  return score;
}

function scoresToWeights(score) {
  const w = new Array(M).fill(0);
  let gross = 0;
  for (let i = 0; i < M; i++) gross += Math.abs(score[i]);
  if (gross <= 0) return w;
  for (let i = 0; i < M; i++) {
    w[i] = (score[i] / gross) * GROSS_TARGET;
    if (w[i] > NAME_CAP) w[i] = NAME_CAP;
    if (w[i] < -NAME_CAP) w[i] = -NAME_CAP;
  }
  // Re-normalise after capping, never above gross 1.
  let capped = 0;
  for (let i = 0; i < M; i++) capped += Math.abs(w[i]);
  if (capped > 1) {
    for (let i = 0; i < M; i++) w[i] /= capped;
  }
  return w;
}

function quantise(weights) {
  const out = {};
  for (let i = 0; i < M; i++) {
    const q = Math.trunc(weights[i] * GRID);
    if (q !== 0) out[SYMBOLS[i]] = q / GRID;
  }
  return out;
}

export function createStrategy() {
  const history = Array.from({ length: M }, () => []);
  const vol = new Array(M).fill(0.01);
  const lastClose = new Array(M).fill(0);
  let current = new Array(M).fill(0);
  let book = {};
  let bars = 0;

  return {
    onBar(hour) {
      bars += 1;
      for (let i = 0; i < M; i++) {
        const close = hour.bars[SYMBOLS[i]].c;
        if (lastClose[i] > 0 && close > 0) {
          const r = Math.log(close / lastClose[i]);
          vol[i] = Math.sqrt(VOL_DECAY * vol[i] * vol[i] + (1 - VOL_DECAY) * r * r);
          if (vol[i] < 0.0005) vol[i] = 0.0005;
          if (vol[i] > 0.2) vol[i] = 0.2;
        }
        lastClose[i] = close;
        history[i].push(close);
        if (history[i].length > MAX_HISTORY) history[i].shift();
      }

      const isDailyBar = hour.t % (24 * HOUR_MS) === 0;
      if (bars > 24 && (isDailyBar || bars === 25)) {
        const score = computeScores(history, vol);
        if (score !== null) {
          const target = scoresToWeights(score);
          let traded = false;
          for (let i = 0; i < M; i++) {
            if (Math.abs(target[i] - current[i]) >= BAND) {
              current[i] = target[i];
              traded = true;
            }
          }
          if (traded) book = quantise(current);
        }
      }
      return { ...book };
    },
  };
}
