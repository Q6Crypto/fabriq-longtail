// A pool may hold mostly out-of-range base tokens valued at the price of
// a tiny trade. Keep that pool accessible, but withhold the reserve sum
// from comparisons and fee proxies. This is a presentation and modeling
// threshold, independent of token age, name or verification status.
export function poolLiquidity(total: number | null, quote?: number | null) {
  if (!(typeof total === "number" && total >= 0 && Number.isFinite(total))) {
    return { tvl: null };
  }
  if (typeof quote === "number" && quote >= 0 && quote < total * 0.01) {
    return { tvl: null, quoteOnlyUsd: quote };
  }
  return { tvl: total };
}
