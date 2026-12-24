import { useContext, useMemo, useState } from "react";
import type { Question, Values } from "../../api/collectTypes";
import { isAnswered, withValue } from "../../lib/answers";
import { FormArea, isOutside, outlineToDraw } from "../../lib/healthArea";
import { PlanMap } from "../plan/PlanMap";
import { FieldName } from "./FieldName";
import { MyPosition } from "./MyPosition";
import { QuestionInput } from "./QuestionInput";

const MAP_HEIGHT = 320;

interface Props {
  /** Latitude and longitude: two numbers, but one question for a person. */
  questions: Question[];
  values: Values;
  about: string;
  onChange: (values: Values) => void;
}

/** Where a village is: the position of the phone, a pin on the map, or two numbers. */
export function PositionField({ questions, values, about, onChange }: Props) {
  const area = useContext(FormArea);
  const [mapIsOpen, setMapIsOpen] = useState(false);
  const outlines = useMemo(() => [outlineToDraw(area)].filter((o) => o !== null), [area]);
  const { lat, lon } = values;
  const pin = typeof lat === "number" && typeof lon === "number" ? { latitude: lat, longitude: lon } : null;
  const isHalf = (lat === undefined) !== (lon === undefined);
  const set = (latitude: number, longitude: number) => onChange({ ...values, lat: latitude, lon: longitude });
  return (
    <div className="position" role="group" aria-label={`Position, ${about}`}>
      <FieldName
        required={questions.some((q) => q.required)}
        isAnswered={questions.every((q) => isAnswered(q, values[q.key]))}
      >
        Position
      </FieldName>
      <div className="ways">
        <MyPosition about={about} onPosition={set} />
        {outlines.length > 0 && (
          <button type="button" className="s" aria-expanded={mapIsOpen} onClick={() => setMapIsOpen(!mapIsOpen)}>
            {mapIsOpen ? "Hide the map" : "Choose on the map"}
          </button>
        )}
      </div>
      {mapIsOpen && (
        <div className="pin-map">
          <p className="small">
            <strong>Click where {about} is.</strong> The blue line is {area?.name}.
          </p>
          <PlanMap
            places={[]}
            outlines={outlines}
            points={null}
            height={MAP_HEIGHT}
            pin={pin}
            onPin={(at) => set(at.latitude, at.longitude)}
          />
        </div>
      )}
      <div className="numbers">
        {questions.map((q) => (
          <div key={q.key}>
            <span className="small muted">{q.label}</span>
            <QuestionInput
              question={q}
              value={values[q.key]}
              about={about}
              sites={[]}
              onChange={(value) => onChange(withValue(values, q.key, value))}
            />
          </div>
        ))}
      </div>
      {isHalf && <span className="problem">A position needs the latitude and the longitude</span>}
      {isOutside(values, area) && (
        <span className="far" role="status">
          This is outside {area?.name} on HCM&apos;s map. Please check it. If it is right, you can leave it.
        </span>
      )}
    </div>
  );
}
