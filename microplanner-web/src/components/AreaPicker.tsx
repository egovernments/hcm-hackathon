// Pick an HCM boundary by typing its name: the API searches HCM's tree (accents, capitals and small typing errors
// are fine). Names repeat, so each result shows its type and where it is.

import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { AreaFound } from "../api/types";
import { ErrorNote } from "./ui";

const WAIT_MS = 300; // after the last key
const MIN_LETTERS = 2;

export function AreaPicker({
  value,
  onChange,
}: {
  value: AreaFound | null;
  onChange: (area: AreaFound | null) => void;
}) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<AreaFound[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [byCode, setByCode] = useState(false);

  useEffect(() => {
    const query = text.trim();
    if (value || byCode || query.length < MIN_LETTERS) {
      setFound(null);
      return;
    }
    let current = true; // an answer to an older query must not replace a newer one
    const timer = setTimeout(() => {
      api.searchAreas(query).then(
        (areas) => {
          if (!current) return;
          setFound(areas);
          setError(null);
        },
        (e: unknown) => current && setError(e),
      );
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text, value, byCode]);

  if (value && !byCode) {
    return (
      <div className="row tight area-chosen">
        <span className="grow">
          <strong>{value.name}</strong> · {value.boundary_type}
          {value.path.length > 0 && <span className="muted"> · {value.path.join(" › ")}</span>}
          <span className="muted small block">{value.code}</span>
        </span>
        <button type="button" className="q" onClick={() => onChange(null)}>
          Change
        </button>
      </div>
    );
  }

  if (byCode) {
    return (
      <div className="stack tight">
        <input
          className="i"
          aria-label="HCM boundary code"
          placeholder="e.g. TST_DIST"
          pattern="[A-Za-z0-9_.:\-]+"
          maxLength={64}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const code = e.target.value.trim();
            // A code typed by hand: HCM checks it when the plan is created.
            onChange(code ? { code, name: code, boundary_type: "", path: [], has_places: true } : null);
          }}
        />
        <button
          type="button"
          className="q small"
          onClick={() => {
            setByCode(false);
            setText("");
            onChange(null);
          }}
        >
          Search by name instead
        </button>
      </div>
    );
  }

  return (
    <div className="stack tight">
      <input
        className="i"
        type="search"
        aria-label="Search the area"
        placeholder="Type its name, e.g. Kimpangu"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={200}
      />
      <ErrorNote error={error} />
      {found?.length === 0 && <p className="muted small flush">Nothing in HCM is called like that.</p>}
      {found && found.length > 0 && (
        <ul className="area-results" aria-label="Areas found">
          {found.map((area) => (
            <li key={area.code}>
              <button
                type="button"
                className="area-result"
                disabled={!area.has_places}
                title={area.has_places ? undefined : "HCM has nothing below this boundary"}
                onClick={() => onChange(area)}
              >
                <strong>{area.name}</strong> · {area.boundary_type}
                {area.path.length > 0 && <span className="muted"> · {area.path.join(" › ")}</span>}
                {!area.has_places && <span className="muted small block">HCM has nothing below it</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="q small"
        onClick={() => {
          setByCode(true);
          setText("");
        }}
      >
        Type a code instead
      </button>
    </div>
  );
}
