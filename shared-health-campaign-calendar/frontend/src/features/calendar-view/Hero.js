import { useMemo, useState } from "react";
import Globe from "./Globe";
import { Ico } from "./icons";
import { countryColours, DISEASES, isRunningOn } from "./model";
import { useCalendarText } from "./text";

/**
 * Title, live numbers, and the globe with a country finder.
 * `list` is what the calendar shows; `mapList` ignores the country filter, so the globe keeps
 * every country that has campaigns under the other filters.
 */
const Hero = ({ list, mapList, allCountries, today, picked, onPick, world, resolve }) => {
  const { t, n, diseaseShort } = useCalendarText();
  const [hover, setHover] = useState(null);
  const [query, setQuery] = useState("");

  const countries = useMemo(() => allCountries.map((key) => resolve(key)), [allCountries, resolve]);
  const onMap = countries.filter((c) => c.code && c.lat !== null);
  const keyOf = (code) => countries.find((c) => c.code === code)?.key;
  const codeOf = (key) => countries.find((c) => c.key === key)?.code || null;

  const colours = countryColours(mapList, today);
  const info = new Map();
  colours.forEach((value, key) => {
    const code = codeOf(key);
    if (code) info.set(code, value);
  });
  const shown = new Set([...colours.values()].map((v) => v.colour));
  const live = list.filter((c) => isRunningOn(c, today));

  const stats = [
    ["SHCC_STAT_CAMPAIGNS", list.length],
    ["SHCC_STAT_COUNTRIES", new Set(list.map((c) => c.countryKey).filter(Boolean)).size],
    ["SHCC_STAT_ORGANISATIONS", new Set(list.map((c) => c.organisation)).size],
    ["SHCC_STAT_RUNNING_TODAY", live.length],
  ];

  const term = query.trim().toLowerCase();
  const found = term ? countries.filter((c) => c.name.toLowerCase().includes(term)).slice(0, 6) : [];
  const count = (key) => mapList.filter((c) => c.countryKey === key).length;
  const choose = (key) => {
    onPick(key);
    setQuery("");
    setHover(null);
  };

  const tip = (code) => {
    const key = keyOf(code);
    const ct = countries.find((c) => c.code === code);
    const mine = mapList.filter((c) => c.countryKey === key);
    const kinds = new Map();
    mine.forEach((c) => kinds.set(c.disease, (kinds.get(c.disease) || 0) + 1));
    const running = mine.some((c) => isRunningOn(c, today));
    return (
      <>
        <strong>{ct?.name}</strong>
        <span>{mine.length === 0 ? t("SHCC_MAP_NONE") : `${n(mine.length, "SHCC_N_CAMPAIGNS")}${running ? ` · ${t("SHCC_RUNNING_TODAY_LOWER")}` : ""}`}</span>
        {[...kinds].slice(0, 4).map(([k, v]) => (
          <em key={k} style={{ "--c": DISEASES.find((d) => d.key === k)?.map }}>
            {diseaseShort(k)}
            {v > 1 && <b>×{v}</b>}
          </em>
        ))}
      </>
    );
  };

  const pickedName = picked ? countries.find((c) => c.key === picked)?.name || picked : null;

  return (
    <section className="hcal-hero" aria-labelledby="hcal-hero-h">
      <div className="hcal-hero-text">
        <p className="hcal-eyebrow">{t("SHCC_APP_TITLE")}</p>
        <h1 id="hcal-hero-h">{t("SHCC_HERO_TITLE")}</h1>
        <p className="hcal-hero-sub">{t("SHCC_HERO_SUB")}</p>
        <dl className="hcal-hero-stats">
          {stats.map(([label, value]) => (
            <div key={label} className={label === "SHCC_STAT_RUNNING_TODAY" ? "is-live" : ""}>
              <dt>{t(label)}</dt>
              <dd>
                {label === "SHCC_STAT_RUNNING_TODAY" && <i aria-hidden="true" />}
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="hcal-hero-map">
        {world !== undefined && (
          <Globe
            world={world}
            countries={onMap}
            info={info}
            picked={codeOf(picked)}
            hover={hover}
            onHover={setHover}
            onPick={(code) => {
              const key = keyOf(code);
              onPick(key && key !== picked ? key : null);
            }}
            tip={tip}
          />
        )}
        <ul className="hcal-map-key" aria-label={t("SHCC_MAP_KEY")}>
          {DISEASES.filter((d) => shown.has(d.map)).map((d) => (
            <li key={d.key}>
              <i style={{ background: d.map }} aria-hidden="true" />
              {diseaseShort(d.key)}
            </li>
          ))}
          <li>
            <i className="live" aria-hidden="true" />
            {t("SHCC_RUNNING_TODAY")}
          </li>
        </ul>
        <p className="hcal-map-note">{t("SHCC_MAP_NOTE")}</p>

        <div className="hcal-find">
          <label htmlFor="hcal-find-in">{t("SHCC_FIND_COUNTRY")}</label>
          <div className="hcal-find-box">
            <Ico name="search" size={16} />
            <input
              id="hcal-find-in"
              type="search"
              value={query}
              autoComplete="off"
              placeholder={n(countries.length, "SHCC_FIND_COUNTRY_PLACEHOLDER")}
              aria-describedby="hcal-find-n"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && found[0]) choose(found[0].key);
                if (e.key === "Escape") setQuery("");
              }}
            />
          </div>
          <p id="hcal-find-n" className="hcal-sr" aria-live="polite">
            {term ? (found.length ? n(found.length, "SHCC_N_COUNTRIES_FOUND") : t("SHCC_NO_COUNTRY_FOUND")) : ""}
          </p>
          {term &&
            (found.length ? (
              <ul className="hcal-find-list" aria-label={t("SHCC_COUNTRIES_FOUND")}>
                {found.map((c) => (
                  <li key={c.key}>
                    <button
                      type="button"
                      onClick={() => choose(c.key)}
                      onMouseEnter={() => setHover(c.code)}
                      onMouseLeave={() => setHover(null)}
                      onFocus={() => setHover(c.code)}
                      onBlur={() => setHover(null)}
                    >
                      <i style={{ background: colours.get(c.key)?.colour || "#c9d3d9" }} aria-hidden="true" />
                      <span>{c.name}</span>
                      <em>{n(count(c.key), "SHCC_N_CAMPAIGNS")}</em>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hcal-find-none">{t("SHCC_NO_COUNTRY_MATCHES", { query: query.trim() })}</p>
            ))}
          {pickedName && (
            <p className="hcal-find-on">
              {t("SHCC_SHOWING_COUNTRY", { country: pickedName })}
              <button type="button" onClick={() => onPick(null)}>
                {t("SHCC_SHOW_ALL_COUNTRIES")}
              </button>
            </p>
          )}
        </div>
      </div>
    </section>
  );
};

export default Hero;
