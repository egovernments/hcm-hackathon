/**
 * "Where does your campaign run?" (design prototype Connect.tsx, Where): the country, then the boundaries at
 * each level, Level 1 down to Level 4. Each level is a DIGIT MultiSelectDropdown that lists the boundaries under
 * everything picked at the level above (GET /v1/areas?parent=...). Without the calendar's area list, the country
 * is typed and the campaign covers the whole country.
 */
import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  Dropdown,
  Loader,
  MultiSelectDropdown,
  TextInput,
} from "@egovernments/digit-ui-components";
import { calendarApi } from "../../services/calendarApi";
import { namesOnly } from "../../localization/enDigitLibrary";
import { MAX_LEVELS, setLevel } from "./addCampaign";
import { ErrMsg, Field } from "./AddLayout";
import { useAreaCountries, useConsoleText } from "./useConsole";

const byContent = (list) => list.map((a) => a.key).join("|");

/** The boundaries listed under each parent key: { [key]: { areas, loading, failed } }. */
const useChildren = (keys) => {
  const results = useQueries({
    queries: keys.map((key) => ({
      queryKey: ["area-children", key],
      queryFn: () => calendarApi.listAreas(key).then((res) => res?.Areas || []),
      staleTime: Infinity,
    })),
  });
  return Object.fromEntries(
    keys.map((key, i) => [
      key,
      {
        areas: results[i].data || [],
        loading: results[i].isLoading,
        failed: results[i].isError,
      },
    ]),
  );
};

/** One level: its options memoised by content, so DIGIT's MultiSelectDropdown does not loop or keep stale chips. */
const Level = ({ n, options, picked, onPick, error }) => {
  const { t } = useConsoleText();
  const nameOf = useMemo(() => namesOnly(t), [t]);
  const optionsKey = byContent(options);
  const pickedKey = byContent(picked);
  /* eslint-disable react-hooks/exhaustive-deps -- memoised by content: new arrays with the same areas keep them */
  const opts = useMemo(
    () => options.map((a) => ({ code: a.key, name: a.name })),
    [optionsKey],
  );
  const selected = useMemo(
    () => opts.filter((o) => picked.some((a) => a.key === o.code)),
    [optionsKey, pickedKey],
  );
  /* eslint-enable react-hooks/exhaustive-deps */
  // DIGIT's chip shows t(code): the place's own name, never its key ("nigeria/bauchi/toro").
  const chipText = useMemo(() => {
    const names = new Map(opts.map((o) => [o.code, o.name]));
    return (key) => names.get(key) ?? nameOf(key);
  }, [opts, nameOf]);
  const label = t("SHCC_AC_LEVEL", { n: n + 1 });
  return (
    <Field
      id={`level-${n}`}
      label={label}
      optional={n > 0}
      error={error}
      labelFor={false}
    >
      <div className="ac-ms">
        <MultiSelectDropdown
          key={optionsKey}
          options={opts}
          optionsKey="name"
          chipsKey="code"
          isSearchable
          disablePortal
          selected={selected}
          defaultLabel={t("SHCC_AC_CHOOSE_LEVEL", { n: n + 1 })}
          ariaLabel={label}
          config={{
            isDropdownWithChip: true,
            numberOfChips: 6,
            clearLabel: t("SHCC_AC_CLEAR_ALL"),
          }}
          onSelect={(sel) => {
            const codes = (sel || []).map((x) => x[1].code);
            if (codes.join("|") === picked.map((a) => a.key).join("|")) return;
            onPick(options.filter((a) => codes.includes(a.key)));
          }}
          t={chipText}
        />
      </div>
    </Field>
  );
};

const AreaPicker = ({ draft, errors, onChange }) => {
  const { t } = useConsoleText();
  const { data: countries = [], isLoading } = useAreaCountries();
  const listed = countries.length > 0;
  const country = draft.country;
  const picks = draft.picks;

  // The parents whose children each level lists: the country for Level 1, then everything picked above.
  const parents = useMemo(() => {
    if (!country?.key) return [];
    return [
      country.key,
      ...picks
        .slice(0, MAX_LEVELS - 1)
        .flat()
        .map((a) => a.key),
    ];
  }, [country, picks]);
  const children = useChildren(parents);

  const levels = [];
  if (country?.key) {
    for (let n = 0; n < MAX_LEVELS; n += 1) {
      const above =
        n === 0 ? [country.key] : (picks[n - 1] || []).map((a) => a.key);
      if (!above.length) break;
      const loading = above.some((k) => children[k]?.loading);
      const options = above.flatMap((k) => children[k]?.areas || []);
      if (loading) {
        levels.push({ n, loading: true, options: [] });
        break;
      }
      if (!options.length) break;
      levels.push({ n, options });
    }
  }
  const failed = parents.some((k) => children[k]?.failed);
  const countryOptions = useMemo(
    () => countries.map((c) => ({ code: c.key, name: c.name })),
    [countries],
  );

  return (
    <>
      {listed ? (
        <Field
          id="country"
          label={t("SHCC_AC_COUNTRY")}
          error={errors.country}
          labelFor={false}
        >
          <Dropdown
            option={countryOptions}
            optionKey="name"
            selected={countryOptions.find((o) => o.code === country?.key)}
            select={(o) =>
              onChange({ country: { key: o.code, name: o.name }, picks: [] })
            }
            placeholder={t("SHCC_AC_CHOOSE_COUNTRY")}
            ariaLabel={t("SHCC_AC_COUNTRY")}
            isSearchable
            t={namesOnly(t)}
          />
        </Field>
      ) : isLoading ? (
        <Loader loaderText={t("SHCC_AC_LOADING_PLACES")} />
      ) : (
        <Field
          id="country"
          label={t("SHCC_AC_COUNTRY")}
          desc={t("SHCC_AC_NO_AREA_LIST")}
          error={errors.country}
        >
          <TextInput
            id="ac-country"
            name="ac-country"
            value={country?.name || ""}
            error={errors.country ? t(errors.country[0]) : undefined}
            onChange={(e) =>
              onChange({
                country: { key: "", name: e.target.value },
                picks: [],
              })
            }
          />
        </Field>
      )}

      {country?.key && (
        <section className="ac-box" aria-labelledby="ac-areas-h">
          <h2 id="ac-areas-h">
            {t("SHCC_AC_BOUNDARIES_IN", { country: country.name })}
          </h2>
          <div className="ac-levels">
            {levels.map((lv) =>
              lv.loading ? (
                <div key={lv.n} id={`ac-level-${lv.n}-wrap`}>
                  <Loader loaderText={t("SHCC_AC_LOADING_PLACES")} />
                  {lv.n === 0 && errors["level-0"] && (
                    <ErrMsg id="ac-level-0-error" error={errors["level-0"]} />
                  )}
                </div>
              ) : (
                <Level
                  key={lv.n}
                  n={lv.n}
                  options={lv.options}
                  picked={picks[lv.n] || []}
                  error={lv.n === 0 ? errors["level-0"] : undefined}
                  onPick={(list) =>
                    onChange({ picks: setLevel(picks, lv.n, list) })
                  }
                />
              ),
            )}
          </div>
          {failed && <p className="ac-desc">{t("SHCC_AC_AREAS_FAILED")}</p>}
        </section>
      )}
    </>
  );
};

/** True when the country lists boundaries (or they are still loading), so Level 1 must be picked. */
export const useLevelOne = (country) => {
  const keys = country?.key ? [country.key] : [];
  const children = useChildren(keys);
  const level = children[country?.key];
  return Boolean(
    country?.key && level && (level.loading || level.areas.length),
  );
};

export default AreaPicker;
