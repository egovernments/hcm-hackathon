import { CheckBox, Dropdown, FilterCard, MultiSelectDropdown } from "@egovernments/digit-ui-components";
import { Ico } from "./icons";
import { DISEASES, SOURCES } from "./model";
import { useCalendarText } from "./text";
import { namesOnly } from "../../localization/enDigitLibrary";

/**
 * One disease filter: DIGIT's CheckBox with its own label hidden, and the label drawn here.
 * CheckBox sentence-cases a visible label ("NTDs" would read "Ntds"); its hidden label is used as is,
 * as the box's accessible name, so the name and the text on screen are the same.
 */
const DiseaseCheck = ({ label, on, onChange, colour, count }) => (
  <label className={`hcal-chk${on ? " is-on" : ""}`}>
    <CheckBox label={label} hideLabel checked={on} onChange={onChange} removeMargin mainClassName="hcal-chk-box" />
    {colour && <i className="hcal-chk-sw" style={{ background: colour }} aria-hidden="true" />}
    <span aria-hidden="true">{label}</span>
    {count !== undefined && (
      <span className="hcal-chk-n" aria-hidden="true">
        {count}
      </span>
    )}
  </label>
);

/** Items for DIGIT's MultiSelectDropdown: code and name, with how many campaigns each has. */
const pickItems = (list) => list.map(({ id, name, n }) => ({ code: id, name: `${name} (${n})` }));
const pickedOf = (items, ids) => items.filter((i) => ids.includes(i.code));
const idsOf = (pairs) => (pairs || []).map(([, option]) => option.code);

/**
 * The filter panel on the left of a calendar page (prototype "Filter"), a DIGIT FilterCard: country (on the
 * all-countries page), disease, organisation and campaign platform. Counts are over the campaigns of the page
 * (one country, or all). Every choice applies at once; "Clear all" shows while a filter is on.
 * On small screens it slides in over the calendar; `onClose` closes it there.
 */
const FilterPanel = ({ campaigns, base, filters, setFilter, filtersOn, onClearAll, countries, onCountry, onClose, sample }) => {
  const { t, organisation, source, diseaseShort } = useCalendarText();
  const { diseases } = filters;

  const organisations = pickItems(
    [...new Set(campaigns.map((c) => c.organisation))]
      .sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
      .map((org) => ({ id: org, name: organisation({ organisation: org }), n: campaigns.filter((c) => c.organisation === org).length }))
  );
  const sources = pickItems(
    SOURCES.filter((s) => campaigns.some((c) => c.source === s.key)).map((s) => ({
      id: s.key,
      name: source(s.key),
      n: campaigns.filter((c) => c.source === s.key).length,
    }))
  );
  const countryOptions = countries
    ? [
        { key: "", name: t("SHCC_ALL_COUNTRIES", { count: campaigns.length }) },
        ...countries.map((ct) => ({ key: ct.key, name: `${ct.name} (${campaigns.filter((c) => c.countryKey === ct.key).length})` })),
      ]
    : null;

  return (
    <aside className="hcal-side" aria-label={t("SHCC_FILTERS")}>
      <FilterCard
        className="hcal-filter-card"
        title={t("SHCC_FILTER")}
        titleIcon={<Ico name="filter" size={20} />}
        layoutType="vertical"
        secondaryActionLabel={filtersOn > 0 ? t("SHCC_CLEAR_ALL") : undefined}
        onSecondaryPressed={filtersOn > 0 ? onClearAll : undefined}
        addClose
        onClose={onClose}
      >
        {countryOptions && (
          <section className="hcal-side-sec">
            <h3 className="hcal-dd-label">{t("SHCC_FILTER_COUNTRY")}</h3>
            <Dropdown
              option={countryOptions}
              optionKey="name"
              selected={countryOptions[0]}
              isSearchable
              ariaLabel={t("SHCC_FILTER_COUNTRY")}
              t={namesOnly(t)}
              select={(o) => o.key && onCountry(o.key)}
            />
          </section>
        )}

        <section className="hcal-side-sec">
          <h3 className="hcal-dd-label" id="hcal-dz-l">
            {t("SHCC_DISEASE")}
          </h3>
          <div className="hcal-chipset" role="group" aria-labelledby="hcal-dz-l">
            <DiseaseCheck label={t("SHCC_ALL_DISEASES")} on={diseases.length === 0} onChange={() => setFilter("diseases", [])} />
            {DISEASES.filter((d) => campaigns.some((c) => c.disease === d.key)).map((d) => {
              const on = diseases.includes(d.key);
              return (
                <DiseaseCheck
                  key={d.key}
                  label={diseaseShort(d.key)}
                  on={on}
                  colour={d.colour}
                  count={base.filter((c) => c.disease === d.key).length}
                  onChange={() => setFilter("diseases", on ? diseases.filter((x) => x !== d.key) : [...diseases, d.key])}
                />
              );
            })}
          </div>
        </section>

        <section className="hcal-side-sec">
          <h3 className="hcal-dd-label">{t("SHCC_FILTER_ORGANISATIONS")}</h3>
          <MultiSelectDropdown
            name="hcal-filter-org"
            ariaLabel={t("SHCC_FILTER_ORGANISATIONS")}
            options={organisations}
            optionsKey="name"
            selected={pickedOf(organisations, filters.organisations)}
            onSelect={(pairs) => setFilter("organisations", idsOf(pairs))}
            defaultLabel={t("SHCC_ALL_ORGANISATIONS")}
            isSearchable
            config={{ isDropdownWithChip: true }}
          />
        </section>

        <section className="hcal-side-sec">
          <h3 className="hcal-dd-label">{t("SHCC_FILTER_SOURCES")}</h3>
          <MultiSelectDropdown
            name="hcal-filter-src"
            ariaLabel={t("SHCC_FILTER_SOURCES")}
            options={sources}
            optionsKey="name"
            selected={pickedOf(sources, filters.sources)}
            onSelect={(pairs) => setFilter("sources", idsOf(pairs))}
            defaultLabel={t("SHCC_ALL_PLATFORMS")}
            config={{ isDropdownWithChip: true }}
          />
        </section>

        {sample && <p className="hcal-note">{t("SHCC_SAMPLE_NOTE")}</p>}
      </FilterCard>
    </aside>
  );
};

export default FilterPanel;
