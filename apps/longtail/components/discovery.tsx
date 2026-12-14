import type { Pool, TokenTopPools } from "@fabriq/longtail-contracts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Boxes,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Gem,
  Layers,
  LayoutGrid,
  ListFilter,
  Search,
  Star,
  X,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import {
  count,
  dex,
  type Filter,
  feeRate,
  type Index,
  pageSize,
  pct,
  poolSpacing,
  type Row,
  reserveCoverage,
  rowsFor,
  type Sort,
  tabs,
  tone,
  usd,
} from "../lib/data";
import { type DiscoveryChoice, rankedChoices } from "../lib/discovery-ranking";
import { CopyMint, Favorite, Mark, Spark, Venue } from "./common";
import { DiscoveryRanking, useDiscoveryRanking } from "./discovery-ranking";

const icons: Record<string, typeof BarChart3> = {
  all: LayoutGrid,
  bluechips: Gem,
  stablecoin: CircleDollarSign,
  commodity: Boxes,
  equity: ChartNoAxesCombined,
  lst: Layers,
  etf: BriefcaseBusiness,
  saved: Star,
};
const defaultFilter: Omit<Filter, "stars"> = {
  category: "all",
  term: "",
  venue: "",
  sort: "volume",
  asc: false,
  active: false,
};

type Props = {
  idx: Index;
  stars: string[];
  favorite: (mint: string) => void;
  subscribe: (mints: string[]) => void;
};

function PoolAddress({ pool }: { pool: Pool }) {
  const spacing = poolSpacing(pool);
  return (
    <div className="choice-address">
      <CopyMint value={pool.address} />
      {spacing !== null && (
        <small>
          {spacing.label} <b>{spacing.value}</b>
        </small>
      )}
    </div>
  );
}

type DiscoveryView = {
  filters: typeof defaultFilter;
  page: number;
  expanded: string;
  frozen: string[];
};

// One return trip in the current tab. A direct visit starts with clean filters.
let returnView:
  | (DiscoveryView & { pool: string; quote: string; ranking?: TokenTopPools })
  | undefined;

function PoolList({
  row,
  idx,
  view,
}: {
  row: Row;
  idx: Index;
  view: DiscoveryView;
}) {
  const [quote, setQuote] = useState(returnView?.quote ?? "");
  const [ranked, setRanked] = useState(Boolean(returnView?.ranking));
  const provider = useDiscoveryRanking(
    row.pools[0].address,
    row.token.mint,
    returnView?.ranking
  );
  const quotes = [...new Set(row.pools.map((p) => p.quote))];
  const currentQuote = quotes.includes(quote) ? quote : "";
  const pools = row.pools.filter(
    (p) => !currentQuote || p.quote === currentQuote
  );
  const matches = rankedChoices(pools, provider.ranking);
  const showRanks = ranked && matches.length > 0;
  const savedRanking = showRanks ? (provider.ranking ?? undefined) : undefined;
  const choices: DiscoveryChoice[] = showRanks
    ? matches
    : pools.map((pool) => ({ pool }));
  const { excluded } = reserveCoverage(choices.map(({ pool }) => pool));
  return (
    <div className="pool-list">
      <div className="pool-label">
        <strong>{row.token.symbol} pools</strong>
        <CopyMint value={row.token.mint} />
        {quotes.length > 1 && (
          <select
            aria-label="Filter by quote"
            onChange={(e) => setQuote(e.target.value)}
            value={currentQuote}
          >
            <option value="">All quotes</option>
            {quotes.map((q) => (
              <option key={q} value={q}>
                {idx.tokens.get(q)?.symbol}
              </option>
            ))}
          </select>
        )}
      </div>
      <DiscoveryRanking
        {...provider}
        choose={setRanked}
        count={pools.length}
        matches={matches.length}
        ranked={showRanks}
      />
      {excluded > 0 && (
        <p className="reserve-note">
          {choices.length === 1
            ? "This pool is excluded"
            : `${excluded} of ${choices.length} pools excluded`}{" "}
          from liquidity totals. We show only the quote side when it accounts
          for less than 1% of reported liquidity.
        </p>
      )}
      <div className="choices" key={`${currentQuote}:${showRanks}`}>
        {choices.map(({ pool: p, stats }) => (
          <div className="choice" key={p.address}>
            <div className="choice-name">
              <Venue name={p.dex} />
              <div>
                <b>
                  <Link
                    aria-label={`View ${row.token.symbol} / ${idx.tokens.get(p.quote)?.symbol} chart on ${dex(p.dex)} · ${p.address}`}
                    href={`/pool/${p.address}`}
                    onNavigate={() => {
                      returnView = {
                        ...view,
                        pool: p.address,
                        quote: currentQuote,
                        ranking: savedRanking,
                      };
                    }}
                    prefetch={false}
                  >
                    {row.token.symbol} / {idx.tokens.get(p.quote)?.symbol}{" "}
                    <ArrowUpRight aria-hidden size={14} />
                  </Link>
                </b>
                <small>
                  {dex(p.dex)} · {feeRate(p.feeBps)}
                </small>
                {stats !== undefined && (
                  <small className="provider-rank">
                    {provider.ranking?.source} #{stats.providerRank}
                  </small>
                )}
              </div>
            </div>
            <PoolAddress pool={p} />
            <div className="provider-price">
              {p.quoteOnlyUsd === undefined ? (
                <>
                  <small>Liquidity</small>
                  {usd(stats ? stats.tvl : p.tvl, true)}
                  {stats !== undefined && (
                    <small>Fabriq {usd(p.tvl, true)}</small>
                  )}
                </>
              ) : (
                <>
                  <small className="reserve-alert">
                    {idx.tokens.get(p.quote)?.symbol ?? "Quote"} side only
                  </small>
                  {usd(p.quoteOnlyUsd, true)}
                </>
              )}
            </div>
            <div className="provider-price">
              <small>24h volume</small>
              {usd(stats ? stats.volume : p.volume, true)}
              {stats !== undefined && (
                <small>Fabriq {usd(p.volume, true)}</small>
              )}
            </div>
            <div>
              <small>{stats ? "Fabriq LP fees" : "LP fees"}</small>
              {usd(p.fees, true)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TokenRow({
  row,
  chosen,
  toggle,
  starred,
  favorite,
}: {
  row: Row;
  chosen: boolean;
  toggle: () => void;
  starred: boolean;
  favorite: Props["favorite"];
}) {
  const t = row.token;
  const { allExcluded, excluded } = reserveCoverage(row.pools);
  const liquidityHint =
    excluded > 0
      ? `Liquidity excludes ${excluded} of ${row.size} pools with imbalanced reserves`
      : undefined;
  const venues = [...new Set(row.pools.map((p) => p.dex.split("_")[0]))];
  return (
    <div className={`token-row row-grid ${chosen ? "expanded" : ""}`}>
      <div className="identity">
        <Favorite
          active={starred}
          click={() => favorite(t.mint)}
          label={t.symbol}
        />
        <button
          aria-expanded={chosen}
          className="token"
          onClick={toggle}
          type="button"
        >
          <Mark token={t} />
          <span>
            <strong>{t.symbol}</strong>
            {allExcluded ? (
              <small className="reserve-alert">
                <span>Imbalanced reserves</span>
                <span>Skewed</span>
              </small>
            ) : (
              <small>{t.name}</small>
            )}
          </span>
        </button>
      </div>
      <div className="amount">
        {usd(row.price)}
        <small className={tone(row.change24h)}>{pct(row.change24h)}</small>
      </div>
      <div className={`change ${tone(row.change24h)}`}>
        {pct(row.change24h)}
      </div>
      <div className="trend">
        <Spark points={t.sparkline} positive={(t.change24h ?? 0) >= 0} />
      </div>
      <div className="venues">
        <span>
          {venues.slice(0, 3).map((name) => (
            <Venue key={name} name={name} />
          ))}
        </span>
        {row.size}
      </div>
      <div className="liquidity" title={liquidityHint}>
        {usd(row.tvl, true)}
      </div>
      <div className="volume">{usd(row.volume, true)}</div>
      <div className="fees">{usd(row.fees, true)}</div>
      <button
        aria-expanded={chosen}
        aria-label={`${chosen ? "Hide" : "Show"} pools for ${t.symbol}`}
        className="icon expand"
        onClick={toggle}
        type="button"
      >
        <ChevronDown size={18} />
      </button>
    </div>
  );
}

function Columns({
  filter,
  onSort,
}: {
  filter: Filter;
  onSort: (key: Sort) => void;
}) {
  const column = (key: Sort, label: string, css: string) => (
    <button
      aria-pressed={key === filter.sort}
      className={css}
      onClick={() => onSort(key)}
      type="button"
    >
      {label}
      {key === filter.sort &&
        (filter.asc ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
    </button>
  );
  return (
    <div className="columns row-grid">
      <span>Token</span>
      {column("price", "Price", "amount")}
      {column("change24h", "24h change", "change")}
      <span className="trend">Trend · 24h</span>
      {column("size", "Pools", "venues")}
      {column("tvl", "Liquidity", "liquidity")}
      {column("volume", "24h volume", "volume")}
      {column("fees", "24h LP fees", "fees")}
    </div>
  );
}

function Filters({
  filter,
  change,
  idx,
}: {
  filter: Filter;
  change: (patch: Partial<Filter>) => void;
  idx: Index;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="filters">
      <button
        aria-expanded={open}
        className={`outline ${open || filter.venue || filter.active ? "selected" : ""}`}
        onClick={() => setOpen(!open)}
        type="button"
      >
        <ListFilter size={16} />
        Filters{Boolean(filter.venue || filter.active) && <Check size={14} />}
      </button>
      {Boolean(open) && (
        <div className="filter-menu panel">
          <div className="between">
            <strong>Filters</strong>
            <button
              aria-label="Close filters"
              className="icon"
              onClick={() => setOpen(false)}
              type="button"
            >
              <X size={16} />
            </button>
          </div>
          <label>
            Exchange
            <select
              onChange={(e) => change({ venue: e.target.value })}
              value={filter.venue}
            >
              <option value="">All exchanges</option>
              {idx.venues.map((name) => (
                <option key={name} value={name}>
                  {dex(name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort by
            <select
              onChange={(e) =>
                change({ sort: e.target.value as Sort, asc: false })
              }
              value={filter.sort}
            >
              <option value="volume">Volume</option>
              <option value="fees">LP fees</option>
              <option value="price">Price</option>
              <option value="change24h">24h change</option>
              <option value="tvl">Liquidity</option>
              <option value="size">Pool count</option>
            </select>
          </label>
          <label className="check">
            <input
              checked={filter.active}
              onChange={(e) => change({ active: e.target.checked })}
              type="checkbox"
            />
            Eligible pools only
          </label>
          <div className="between">
            <button
              className="text-link"
              onClick={() =>
                change({ active: false, venue: "", sort: "volume", asc: false })
              }
              type="button"
            >
              Reset
            </button>
            <button
              className="primary"
              onClick={() => setOpen(false)}
              type="button"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Tokens({
  visible,
  view,
  choose,
  ...props
}: {
  visible: Row[];
  view: DiscoveryView;
  choose: (mint: string) => void;
} & Props) {
  return visible.map((row) => {
    const id = row.token.mint;
    const chosen = id === view.expanded;
    return (
      <Fragment key={id}>
        <TokenRow
          chosen={chosen}
          favorite={props.favorite}
          row={row}
          starred={props.stars.includes(id)}
          toggle={() => {
            if (chosen) {
              choose("");
              return;
            }
            choose(id);
          }}
        />
        {Boolean(chosen) && <PoolList idx={props.idx} row={row} view={view} />}
      </Fragment>
    );
  });
}

function sortedPage(rows: Row[], frozen: string[], page: number) {
  if (!frozen.length) {
    return rows.slice(page * pageSize, (page + 1) * pageSize);
  }
  const map = new Map(rows.map((r) => [r.token.mint, r]));
  return frozen.map((id) => map.get(id)).filter((r): r is Row => !!r);
}

export function DiscoveryPanel(props: Props) {
  const { idx, stars, subscribe } = props;
  const categories = tabs(idx, stars);
  const [filters, set] = useState(returnView?.filters ?? defaultFilter);
  const filter = { ...filters, stars };
  const [page, setPage] = useState(returnView?.page ?? 0);
  const [expanded, choose] = useState(returnView?.expanded ?? "");
  const [frozen, freeze] = useState<string[]>(returnView?.frozen ?? []);
  useEffect(() => {
    if (returnView) {
      const link = document.querySelector<HTMLAnchorElement>(
        `.choice a[href="/pool/${returnView.pool}"]`
      );
      link?.focus({ preventScroll: true });
      link?.scrollIntoView({ block: "nearest" });
      returnView = undefined;
    }
  }, []);
  const rows = useMemo(
    () => rowsFor(idx, { ...filters, stars }),
    [idx, filters, stars]
  );
  const max = Math.max(1, Math.ceil(rows.length / pageSize));
  const active = Math.min(page, max - 1);
  const visible = sortedPage(
    rows,
    rows.some((r) => r.token.mint === expanded) ? frozen : [],
    active
  );
  const subscription = visible.map((row) => row.token.mint).join(",");
  useEffect(() => {
    subscribe(subscription ? subscription.split(",") : []);
  }, [subscribe, subscription]);
  function go(index: number) {
    choose("");
    freeze([]);
    setPage(index);
  }
  function change(patch: Partial<Filter>) {
    go(0);
    set((prev) => ({ ...prev, ...patch }));
  }
  return (
    <section>
      <div className="headline">
        <div className="heading">
          <h1>Discovery</h1>
          <span className="count">
            {count(rows.length)} {rows.length === 1 ? "token" : "tokens"}
          </span>
          <select
            aria-label="Category"
            className="mobile-category"
            onChange={(e) => change({ category: e.target.value })}
            value={filter.category}
          >
            {categories.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="tools">
          <label className="search">
            <Search size={17} />
            <input
              aria-label="Search token, mint or pool"
              autoCapitalize="none"
              autoCorrect="off"
              onChange={(e) => change({ term: e.target.value })}
              placeholder="Search token, mint or pool"
              spellCheck={false}
              type="search"
              value={filter.term}
            />
          </label>
          <Filters change={change} filter={filter} idx={idx} />
        </div>
      </div>
      <div className="categories">
        {categories.map(({ id, label, tokenCount }) => {
          const Icon = icons[id] ?? BarChart3;
          return (
            <button
              aria-pressed={id === filter.category}
              key={id}
              onClick={(event) => {
                change({ category: id });
                event.currentTarget.scrollIntoView({
                  block: "nearest",
                  inline: "nearest",
                });
              }}
              type="button"
            >
              <Icon size={16} />
              {label}
              {tokenCount !== undefined && <span>{count(tokenCount)}</span>}
            </button>
          );
        })}
      </div>
      <div className="market panel" data-sort={filter.sort}>
        <Columns
          filter={filter}
          onSort={(sort) =>
            change({ sort, asc: sort === filter.sort && !filter.asc })
          }
        />
        <Tokens
          {...props}
          choose={(mint) => {
            freeze(mint ? visible.map((r) => r.token.mint) : []);
            choose(mint);
          }}
          view={{ filters, page, expanded, frozen }}
          visible={visible}
        />
        {!visible.length && (
          <div className="empty">
            <h2>
              {filter.category === "saved" &&
              !stars.some((mint) => idx.byBase.has(mint))
                ? "Your watchlist is empty"
                : "No matching tokens"}
            </h2>
            <p>
              {filter.category === "saved"
                ? "Star any token to follow it here."
                : "Try another name, mint or category."}
            </p>
            <button
              className="outline"
              onClick={() => change(defaultFilter)}
              type="button"
            >
              Show all tokens
            </button>
          </div>
        )}
        <div className="pagination">
          <span>
            {count(rows.length ? active * pageSize + 1 : 0)}–
            {count(Math.min(rows.length, (active + 1) * pageSize))} of{" "}
            {count(rows.length)}
          </span>
          <div>
            <button
              aria-label="Previous page"
              className="icon"
              disabled={!active}
              onClick={() => {
                go(active - 1);
                window.scrollTo(0, 0);
              }}
              type="button"
            >
              <ChevronLeft size={18} />
            </button>
            <label>
              Page{" "}
              <select
                aria-label="Page"
                onChange={(e) => {
                  go(Number(e.target.value));
                  window.scrollTo(0, 0);
                }}
                value={active}
              >
                {Array.from({ length: max }, (_, i) => i).map((i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
              </select>{" "}
              of {max}
            </label>
            <button
              aria-label="Next page"
              className="icon"
              disabled={active + 1 >= max}
              onClick={() => {
                go(active + 1);
                window.scrollTo(0, 0);
              }}
              type="button"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
