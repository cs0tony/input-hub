import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { useTranslation } from "react-i18next";
import { Check, Github, RefreshCw, Search, Star, X } from "lucide-react";
import { searchPlugins, type CommunityItem, type PluginInfo } from "../../api/plugins";
import { vars } from "../../theme/tokens.stylex";
import Button from "../ui/Button";
import SelectBox from "../ui/Select";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { RepositoryLink } from "./PluginDetails";

const styles = stylex.create({
  toolbar: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  search: {
    display: "flex", flex: "1 1 260px", alignItems: "center", gap: 6, paddingInline: 6,
    backgroundColor: vars.colorBgPanel, borderRadius: vars.radiusMd, height: 38,
    borderWidth: 1, borderStyle: "solid", borderColor: vars.colorBorder,
    ":focus-within": { borderColor: vars.colorAccent },
  },
  input: { flex: 1, minWidth: 0, fontSize: 13, color: vars.colorFg, backgroundColor: "transparent", padding: 0 },
  icon: {
    display: "inline-flex", justifyContent: "center", alignItems: "center", flexShrink: 0,
    color: vars.colorFgDim, borderRadius: vars.radiusPill, width: 28, height: 28,
    ":hover": { color: vars.colorFg, backgroundColor: vars.colorBgHover },
    ":disabled": { opacity: 0.5, cursor: "default" },
  },
  refresh: { width: 36, height: 36, color: vars.colorFg },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(345px, 100%), 1fr))", gap: 16 },
  card: {
    position: "relative", minWidth: 0, padding: "18px 20px", overflowWrap: "anywhere",
    borderWidth: 1, borderStyle: "solid", borderColor: "transparent", gap: 10,
    ":hover": { borderColor: vars.colorBorderStrong },
    ":focus-within": { borderColor: vars.colorAccent },
  },
  details: {
    display: "flex", flexDirection: "column", alignItems: "stretch", textAlign: "start", flexGrow: 1,
    padding: 0, gap: 12, overflowWrap: "anywhere",
    "::after": { content: '""', position: "absolute", inset: 0, borderRadius: vars.radiusLg },
  },
  heading: { display: "flex", gap: 12, alignItems: "center" },
  avatar: { width: 38, height: 38, flexShrink: 0, borderRadius: vars.radiusPill },
  fallback: {
    display: "flex", alignItems: "center", justifyContent: "center",
    backgroundColor: vars.colorBgRaised, color: vars.colorFgDim,
  },
  name: { display: "block", fontSize: 15, fontWeight: 600, overflowWrap: "anywhere" },
  description: {
    fontSize: 13, lineHeight: 1.6, color: vars.colorFgDim, display: "-webkit-box",
    WebkitBoxOrient: "vertical", WebkitLineClamp: 3, overflow: "hidden",
  },
  footer: { display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" },
  meta: { display: "flex", alignItems: "center", gap: 5, color: vars.colorFgDim, fontSize: 12 },
  action: { position: "relative", minWidth: 0 },
  center: { display: "flex", justifyContent: "center", paddingBlock: 16 },
  error: {
    position: "sticky", top: 0, bottom: 0, zIndex: 1, flexShrink: 0, maxHeight: "25vh", overflowY: "auto",
    padding: "12px 16px", borderRadius: vars.radiusMd, backgroundColor: vars.colorBgPanel,
    color: vars.colorDanger, overflowWrap: "anywhere", fontSize: 13,
  },
});

function Avatar({ owner }: { owner: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span {...stylex.props(styles.avatar, styles.fallback)}><Github size={20} /></span>
  ) : (
    <img
      src={`https://github.com/${encodeURIComponent(owner)}.png?size=80`}
      alt="" loading="lazy" referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      {...stylex.props(styles.avatar)}
    />
  );
}

type Sort = "stars" | "updated";
interface Props {
  plugins: PluginInfo[];
  disabled: boolean;
  onSelect: (repository: string, installed?: PluginInfo) => void;
}

export default function PluginCommunity({ plugins, disabled, onSelect }: Props) {
  const { t, i18n } = useTranslation();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("stars");
  const [items, setItems] = useState<CommunityItem[]>([]);
  const [stale, setStale] = useState(false);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const request = useRef(0);
  const failedPage = useRef(1);
  const sentinel = useRef<HTMLDivElement>(null);

  async function load(page: number, refresh = false) {
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const result = await searchPlugins(query, sort, page, refresh);
      if (request.current !== id) return;
      setItems((previous) => {
        if (page === 1) return result.items;
        const seen = new Set(previous.map((item) => item.repository));
        return previous.concat(result.items.filter((item) => !seen.has(item.repository)));
      });
      setNext(result.hasMore && result.items.length > 0 ? page + 1 : null);
      setStale((previous) => (page !== 1 && previous) || result.stale);
    } catch (e) {
      if (request.current === id) {
        failedPage.current = page;
        setError(String(e));
      }
    } finally {
      if (request.current === id) setLoading(false);
    }
  }

  useEffect(() => {
    setItems([]);
    setLoading(true);
    setError("");
    setNext(null);
    setStale(false);
    const id = request.current;
    queueMicrotask(() => { if (id === request.current) void load(1); });
    return () => { request.current++; };
  }, [query, sort]);

  useEffect(() => {
    if (!next || loading || error || !sentinel.current || typeof IntersectionObserver === "undefined") return;
    const id = request.current;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && request.current === id) {
        observer.disconnect();
        void load(next);
      }
    });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [next, loading, error]);

  function search(value: string) {
    if (value.trim() === query) void load(1, true);
    else setQuery(value.trim());
  }
  const installed = new Map(plugins.filter((p) => p.origin).map((p) => [p.origin!.repository.toLowerCase(), p]));
  return (
    <>
      <div {...stylex.props(styles.toolbar)}>
        <form
          {...stylex.props(styles.search)}
          role="search"
          onSubmit={(e) => { e.preventDefault(); search(input); }}
        >
          <button type="submit" title={t("plugins.search")} {...stylex.props(styles.icon)}><Search size={17} /></button>
          <input
            {...stylex.props(styles.input)}
            value={input}
            aria-label={t("plugins.search")}
            placeholder={t("plugins.search")}
            onChange={(event) => {
              setInput(event.target.value);
              if (event.target.value === "") setQuery("");
            }}
          />
          {input && (
            <button
              type="button" title={t("common.cancel")} {...stylex.props(styles.icon)}
              onClick={() => { setInput(""); setQuery(""); }}
            >
              <X size={15} />
            </button>
          )}
        </form>
        <SelectBox
          value={sort}
          options={[{ value: "stars", label: t("plugins.stars") }, { value: "updated", label: t("plugins.updated") }]}
          onChange={(value) => { setSort(value as Sort); setQuery(input.trim()); }}
          ariaLabel={t(sort === "stars" ? "plugins.stars" : "plugins.updated")}
        />
        <button
          {...stylex.props(styles.icon, styles.refresh)} disabled={loading}
          title={t("plugins.refresh")} onClick={() => search(input)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {stale && <Hint>{t("plugins.stale")}</Hint>}
      {items.length > 0 && (
        <div {...stylex.props(styles.grid)}>
          {items.map((item) => {
            const { repository } = item;
            const [owner, name] = repository.split("/");
            const plugin = installed.get(repository.toLowerCase());
            const current = plugin && !plugin.origin?.updateAvailable;
            const date = new Date(item.updatedAt);
            const select = () => onSelect(repository, plugin);
            return (
              <article key={repository} {...stylex.props(panelStyles.card, styles.card)}>
                <button disabled={disabled} {...stylex.props(styles.details)} onClick={select}>
                  <span {...stylex.props(styles.heading)}>
                    <Avatar owner={owner} />
                    <span>
                      <span {...stylex.props(styles.name)}>{plugin?.name || name}</span>
                      <span {...stylex.props(panelStyles.hint)}>{owner}</span>
                    </span>
                  </span>
                  <span {...stylex.props(styles.description)}>{item.description}</span>
                </button>
                <div {...stylex.props(styles.action)}>
                  <RepositoryLink repository={repository} />
                </div>
                <div {...stylex.props(styles.footer)}>
                  <span {...stylex.props(styles.meta)}>
                    <Star size={14} /> {item.stars.toLocaleString(i18n.language)}
                    {!Number.isNaN(date.valueOf()) && " · " + date.toLocaleDateString(i18n.language)}
                  </span>
                  <div {...stylex.props(styles.action)}>
                    <Button variant={current ? "secondary" : "primary"} size="sm" disabled={disabled} onClick={select}>
                      {current && <Check size={14} />}
                      {t(current ? "plugins.installed" : plugin ? "plugins.upgrade" : "plugins.install")}
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {error && <div role="alert" {...stylex.props(styles.error)}>{error}</div>}
      <div ref={sentinel} {...stylex.props(styles.center)} role="status">
        {loading ? <Busy>{t("common.loading")}</Busy> : error ? (
          <Button onClick={() => void load(failedPage.current, true)}>{t("picker.retry")}</Button>
        ) : next ? (
          <Button onClick={() => void load(next)}>{t("plugins.more")}</Button>
        ) : items.length === 0 && <Hint>{t("plugins.noResults")}</Hint>}
      </div>
    </>
  );
}
