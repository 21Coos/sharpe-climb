# Robust cross-sectional momentum with volatility scaling and a trade band

Market-neutral multi-horizon momentum (24h/72h/168h demeaned log returns,
weighted toward slower horizons), each score standardised by the symbol's
EWMA hourly volatility and shrunk with tanh so extreme readings saturate.
Daily rebalance only, 0.02 no-trade band, gross target 0.9, 0.35 per-name
cap. Rationale: slow drifts are what a weekly reversal fights; trading
rarely and only outside a band keeps fees, slippage and price impact small
enough to survive doubled costs, and volatility scaling stops the jumpy
pools from dominating the book's variance.
