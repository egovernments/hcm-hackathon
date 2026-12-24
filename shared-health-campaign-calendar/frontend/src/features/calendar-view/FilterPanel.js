import { useMemo, useState } from "react";
import { Button, MultiSelectDropdown } from "@egovernments/digit-ui-components";
import { Ico } from "./icons";
import { DISEASES, SOURCES, orgKey } from "./model";
import PlaceFilter from "./PlaceFilter";
import { useCalendarText } from "./text";
import { namesOnly } from "../../localization/enDigitLibrary";

/**
 * One disease filter, as the prototype's chip: a button that is pressed while its disease is picked, with a
 * checkbox (several can be picked), the disease's colour, its name and "- 2 campaigns" (the campaigns of the page with that disease).
 * Name and count are one run of text, so a long name wraps like a sentence.
 */
const DiseaseCheck = ({ label, on, onChange, colour, count }) => {
  const { n } = useCalendarText();
  return (
  <button type="button" className={`hcal-chk${on ? " is-on" : ""}`} aria-pressed={on} onClick={onChange}>
    <span className="hcal-chk-box" aria-hidden="true">
      {on && <Ico name="check" size={12} />}
    </span>
    {colour && <i className="hcal-chk-sw" style={{ background: colour }} aria-hidden="true" />}
    <span className="hcal-chk-t">
      {label}
      {count !== undefined && (
        <>
          {" "}
          <span className="hcal-chk-n">
            <span aria-hidden="true">- </span>
            {n(count, "SHCC_N_CAMPAIGNS")}
          </span>
        </>
      )}
    </span>
  </button>
  );
};

/**
 * A filter on DIGIT's MultiSelectDropdown, as the prototype's: search, tick, picks shown as chips with Clear All.
 * options: [{ code, name }]; value: the picked codes. The dropdown shows and searches t(code), so codes are
 * turned into their names; its own words ("No results found") are translated.
 * The dropdown sets its own state whenever `options` or its selection is a new array, so both keep their
 * identity while their contents stay the same (a new array on every render would never settle).
 */
const MultiFilter = ({ id, label, allLabel, options: given, value, onChange }) => {
  const { t } = useCalendarText();
  const words = namesOnly(t);
  const optionsKey = given.map((o) => `${o.code}\u0001${o.name}`).join("\u0002");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- by content, on purpose
  const options = useMemo(() => given, [optionsKey]);
  const valueKey = value.join("\u0002");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- by content, on purpose
  const selected = useMemo(() => options.filter((o) => value.includes(o.code)), [options, valueKey]);
  const nameOf = (code) => options.find((o) => o.code === code)?.name ?? words(code);
  return (
    <section className={`hcal-side-sec${value.length ? " has-chips" : ""}`}>
      <h3 className="hcal-dd-label" id={`${id}-l`}>
        {label}
      </h3>
      <div className="hcal-ms">
        {/* Remounted when the names change (countries get their names once the map has loaded): the dropdown
            keeps the chips' words from its first render. */}
        <MultiSelectDropdown
          key={optionsKey}
          name={id}
          ariaLabel={label}
          options={options}
          optionsKey="name"
          chipsKey="name"
          selected={selected}
          onSelect={(pairs) => onChange((pairs || []).map(([, option]) => option.code))}
          defaultLabel={allLabel}
          isSearchable
          disablePortal
          // Chips only once something is picked: DIGIT keeps an empty, spaced chip row under the field otherwise.
          config={{ isDropdownWithChip: value.length > 0, numberOfChips: 3, clearLabel: t("SHCC_CLEAR_ALL_CHIPS") }}
          t={nameOf}
        />
      </div>
    </section>
  );
};

/**
 * The filter panel on the left of a calendar page (prototype "Filter"): country, state and district (one country), disease,
 * campaign type, organisation and campaign platform. Counts are over the campaigns of the page. Every choice
 * applies at once; "Clear all" shows while a filter or a country is picked, and clears both. Picking countries opens their calendar (onCountries).
 * On small screens it slides in over the calendar; `onClose` closes it there.
 */
const FilterPanel = ({ campaigns, base, filters, setFilter, filtersOn, onClearAll, countries, picked = [], onCountries, onClose, sample }) => {
  const { t, orgLabel, source, diseaseShort } = useCalendarText();
  const { diseases, types } = filters;

  const organisations = [...new Set(campaigns.map(orgKey))]
    .map((key) => ({ code: key, name: orgLabel(key) }))
    .sort((a, b) => (a.code === "" ? 1 : b.code === "" ? -1 : a.name.localeCompare(b.name)));
  const sources = SOURCES.filter((s) => campaigns.some((c) => c.source === s.key)).map((s) => ({ code: s.key, name: source(s.key) }));
  // Campaign types follow the diseases picked.
  const typeOptions = [...new Set(campaigns.filter((c) => !diseases.length || diseases.includes(c.disease)).map((c) => c.intervention))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
    .map((type) => ({ code: type, name: type }));
  const shown = DISEASES.filter((d) => campaigns.some((c) => c.disease === d.key)).map((d) => d.key);
  // No disease filter means every disease, so every box is ticked. Unticking "All diseases" empties the boxes to pick
  // from; until one is picked the calendar still shows every campaign.
  const [emptied, setEmptied] = useState(false);
  const all = diseases.length === 0 && !emptied;
  const pickDiseases = (picked) => {
    const next = shown.every((k) => picked.includes(k)) ? [] : picked;
    setEmptied(picked.length === 0);
    setFilter("diseases", next);
    // Drop campaign types that no longer belong to the diseases picked.
    if (next.length) setFilter("types", types.filter((k) => campaigns.some((c) => next.includes(c.disease) && c.intervention === k)));
  };

  return (
    <aside className="hcal-side" aria-label={t("SHCC_FILTERS")}>
      <h2 className="hcal-filter-h">
        <Ico name="filterFilled" size={20} />
        {t("SHCC_FILTER")}
        {(filtersOn > 0 || picked.length > 0) && (
          <span className="hcal-filter-clear">
            <Button
              variation="link"
              size="small"
              label={t("SHCC_CLEAR_ALL")}
              onClick={() => {
                setEmptied(false);
                onClearAll();
                if (picked.length > 0) onCountries?.([]); // the countries picked are part of "all"
              }}
            />
          </span>
        )}
        <button type="button" className="hcal-filter-close" aria-label={t("SHCC_CLOSE_FILTERS")} onClick={onClose}>
          <Ico name="close" size={20} />
        </button>
      </h2>

      {/* Only once the countries are known: before that the dropdown would report the page's countries as unpicked. */}
      {countries && countries.length > 0 && (
        <MultiFilter
          id="hcal-filter-country"
          label={t("SHCC_FILTER_COUNTRY")}
          allLabel={t("SHCC_ALL_COUNTRIES_TITLE")}
          options={countries.map((ct) => ({ code: ct.key, name: ct.name }))}
          value={picked}
          onChange={(next) => [...next].sort().join(",") !== [...picked].sort().join(",") && onCountries(next)}
        />
      )}

      {picked.length === 1 && !sample && <PlaceFilter key={picked[0]} country={picked[0]} filters={filters} setFilter={setFilter} Filter={MultiFilter} />}

      <section className="hcal-side-sec">
        <h3 className="hcal-dd-label" id="hcal-dz-l">
          {t("SHCC_DISEASE")}
        </h3>
        <div className="hcal-chipset" role="group" aria-labelledby="hcal-dz-l">
          <DiseaseCheck label={t("SHCC_ALL_DISEASES")} on={all} onChange={() => pickDiseases(all ? [] : shown)} />
          {DISEASES.filter((d) => shown.includes(d.key)).map((d) => {
            const on = all || diseases.includes(d.key);
            return (
              <DiseaseCheck
                key={d.key}
                label={diseaseShort(d.key)}
                on={on}
                colour={d.colour}
                count={base.filter((c) => c.disease === d.key).length}
                onChange={() => pickDiseases(on ? (all ? shown : diseases).filter((x) => x !== d.key) : [...diseases, d.key])}
              />
            );
          })}
        </div>
      </section>

      <MultiFilter
        key={diseases.join(",")}
        id="hcal-filter-type"
        label={t("SHCC_FILTER_TYPES")}
        allLabel={t("SHCC_ALL_TYPES")}
        options={typeOptions}
        value={types}
        onChange={(next) => setFilter("types", next)}
      />
      <MultiFilter
        id="hcal-filter-org"
        label={t("SHCC_FILTER_ORGANISATIONS")}
        allLabel={t("SHCC_ALL_ORGANISATIONS")}
        options={organisations}
        value={filters.organisations}
        onChange={(next) => setFilter("organisations", next)}
      />
      <MultiFilter
        id="hcal-filter-src"
        label={t("SHCC_FILTER_SOURCES")}
        allLabel={t("SHCC_ALL_PLATFORMS")}
        options={sources}
        value={filters.sources}
        onChange={(next) => setFilter("sources", next)}
      />

      {sample && <p className="hcal-note">{t("SHCC_SAMPLE_NOTE")}</p>}
    </aside>
  );
};

export default FilterPanel;
