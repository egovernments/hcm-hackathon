/**
 * "Where does your campaign run?": the country, then places in it found by name in the calendar's area list
 * (GET /v1/areas, GET /v1/areas/_search). Without an area list, places are typed as name paths.
 * No place picked means the whole country.
 */
import { useEffect, useState } from "react";
import { Button, CardText, Dropdown, ErrorMessage, LabelFieldPair, Loader, Tag, TextInput } from "@egovernments/digit-ui-components";
import { calendarApi } from "../../services/calendarApi";
import { useAreaCountries, useConsoleText } from "./useConsole";

const SEARCH_DELAY = 300;

const AreaPicker = ({ country, areas, onCountry, onAreas, errors }) => {
  const { t } = useConsoleText();
  const { data: countries = [], isLoading } = useAreaCountries();
  const [q, setQ] = useState("");
  const [found, setFound] = useState([]);
  const [state, setState] = useState("idle"); // idle | searching | done | failed
  const [typed, setTyped] = useState("");
  const listed = countries.length > 0;

  useEffect(() => {
    const term = q.trim();
    if (!listed || !country || term.length < 2) {
      setFound([]);
      setState("idle");
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      setState("searching");
      calendarApi
        .searchAreas(country, term)
        .then((res) => {
          if (!live) return;
          setFound((res?.Areas || []).filter((a) => a.path && a.path !== country));
          setState("done");
        })
        .catch(() => live && setState("failed"));
    }, SEARCH_DELAY);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, country, listed]);

  const add = (path) => {
    if (path && !areas.includes(path)) onAreas([...areas, path]);
  };
  const addTyped = () => {
    const text = typed.trim();
    if (!text) return;
    add(text.toLowerCase().startsWith(country.trim().toLowerCase()) ? text : `${country.trim()} / ${text}`);
    setTyped("");
  };

  const here = country.trim();
  const countryError = errors.country && (
    <div id="cs-country-error">
      <ErrorMessage message={t(errors.country)} showIcon />
    </div>
  );

  return (
    <div className="cs-where">
      <LabelFieldPair vertical removeMargin className="cs-field">
        {listed ? (
          <>
            <span className="cs-field-label" aria-hidden="true">
              {t("SHCC_CS_FIELD_COUNTRY")}
            </span>
            <Dropdown
              option={countries}
              optionKey="name"
              selected={countries.find((c) => c.name === country)}
              select={(c) => {
                onCountry(c.name);
                onAreas([]);
                setQ("");
              }}
              placeholder={t("SHCC_CS_CHOOSE_COUNTRY")}
              ariaLabel={t("SHCC_CS_FIELD_COUNTRY")}
              isSearchable
            />
          </>
        ) : (
          <>
            <label htmlFor="cs-country">{t("SHCC_CS_FIELD_COUNTRY")}</label>
            <TextInput
              id="cs-country"
              name="cs-country"
              label={t("SHCC_CS_FIELD_COUNTRY")}
              value={country}
              error={errors.country}
              aria-describedby="cs-country-hint"
              onChange={(e) => onCountry(e.target.value)}
            />
          </>
        )}
        {!listed && !isLoading && (
          <p className="cs-hint" id="cs-country-hint">
            {t("SHCC_CS_NO_AREA_LIST")}
          </p>
        )}
        {countryError}
      </LabelFieldPair>

      {here && (
        <LabelFieldPair vertical removeMargin className="cs-field">
          <label htmlFor={listed ? "cs-area-q" : "cs-area-typed"}>{t("SHCC_CS_PLACES_IN", { country: here })}</label>
          <p className="cs-hint">{t(listed ? "SHCC_CS_PLACES_HINT" : "SHCC_CS_PLACES_TYPED_HINT")}</p>
          {listed ? (
            <>
              <TextInput id="cs-area-q" name="cs-area-q" type="search" label={t("SHCC_CS_PLACES_IN", { country: here })} value={q} onChange={(e) => setQ(e.target.value)} />
              <p className="cs-sr" aria-live="polite">
                {state === "done" ? t("SHCC_CS_PLACES_FOUND", { count: found.length }) : ""}
              </p>
              {state === "searching" && <Loader loaderText={t("SHCC_CS_SEARCHING")} />}
              {state === "failed" && <ErrorMessage message={t("SHCC_CS_PLACES_FAILED")} showIcon />}
              {state === "done" && !found.length && <CardText className="cs-hint">{t("SHCC_CS_PLACES_NONE")}</CardText>}
              {found.length > 0 && (
                <ul className="cs-found">
                  {found.map((a) => (
                    <li key={a.key}>
                      <span>
                        <strong>{a.name}</strong>
                        <small>
                          {a.levelName ? `${a.levelName} · ` : ""}
                          {a.path}
                        </small>
                      </span>
                      <Button
                        variation="secondary"
                        size="small"
                        icon={areas.includes(a.path) ? "Check" : "Add"}
                        label={t("SHCC_CS_ADD_PLACE")}
                        ariaLabel={`${t("SHCC_CS_ADD_PLACE")} ${a.path}`}
                        onClick={() => add(a.path)}
                        isDisabled={areas.includes(a.path)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <div className="cs-row">
              <TextInput id="cs-area-typed" name="cs-area-typed" label={t("SHCC_CS_PLACES_IN", { country: here })} value={typed} onChange={(e) => setTyped(e.target.value)} />
              <Button variation="secondary" icon="Add" label={t("SHCC_CS_ADD_PLACE")} onClick={addTyped} />
            </div>
          )}

          {areas.length > 0 ? (
            // DIGIT's Chip names its remove button in English only ("Remove …"), so each place is a Tag with
            // its own localised remove Button.
            <ul className="cs-chips" aria-label={t("SHCC_CS_PLACES_PICKED")}>
              {areas.map((a) => (
                <li key={a}>
                  <Tag type="monochrome" label={a} />
                  <Button
                    variation="teritiary"
                    size="small"
                    icon="Close"
                    label=""
                    ariaLabel={t("SHCC_CS_REMOVE_PLACE", { place: a })}
                    onClick={() => onAreas(areas.filter((x) => x !== a))}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <CardText className="cs-hint">{t("SHCC_CS_WHOLE_COUNTRY", { country: here })}</CardText>
          )}
        </LabelFieldPair>
      )}
    </div>
  );
};

export default AreaPicker;
