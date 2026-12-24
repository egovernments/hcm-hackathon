import { useState } from "react";
import { sameName } from "../../lib/answers";

/** A name and a button. No <form>: Enter adds the name and must not send anything. */
export function AddByName({
  label,
  button,
  taken,
  onAdd,
}: {
  label: string;
  button: string;
  taken: string[];
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const typed = name.trim();
  const known = typed !== "" && taken.some((t) => sameName(t, typed));
  const add = () => {
    if (!typed || known) return;
    onAdd(typed);
    setName("");
  };
  return (
    <div className="gap-above">
      <div className="row tight add-name">
        <input
          className="i"
          aria-label={label}
          placeholder={label}
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
        />
        <button type="button" className="s" disabled={!typed || known} onClick={add}>
          {button}
        </button>
      </div>
      {known && <span className="problem">This name is in the list already</span>}
    </div>
  );
}
