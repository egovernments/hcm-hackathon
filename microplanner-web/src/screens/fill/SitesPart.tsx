import { useState } from "react";
import type { Answers, Layout, Values } from "../../api/collectTypes";
import { addNamed, isAtDepot, NAME, removeListed, renameSite, sameName, setListed, siteNames } from "../../lib/answers";
import { AddByName } from "./AddByName";
import { Questions } from "./Questions";

interface Props {
  layout: Layout;
  answers: Answers;
  onChange: (answers: Answers) => void;
}

/** The places where people get the nets, and what the form asks about each. */
export function SitesPart({ layout, answers, onChange }: Props) {
  const names = siteNames(answers);
  return (
    <>
      <p>
        Where do people come to get what the campaign gives? Often a health post, a school or a church. In the next part
        you choose one of them for each village.
      </p>
      {answers.sites.map((site, index) => (
        <SiteCard
          key={index}
          layout={layout}
          site={site}
          others={names.filter((_, i) => i !== index)}
          onName={(name) => onChange(renameSite(answers, index, name))}
          onValues={(values) => onChange(setListed(answers, "sites", index, values))}
          onRemove={() => onChange(removeListed(answers, "sites", index))}
        />
      ))}
      <AddByName
        label="Name of a site"
        button="Add the site"
        taken={names}
        onAdd={(name) => onChange(addNamed(answers, "sites", name))}
      />
    </>
  );
}

function SiteCard({
  layout,
  site,
  others,
  onName,
  onValues,
  onRemove,
}: {
  layout: Layout;
  site: Values;
  others: string[];
  onName: (name: string) => void;
  onValues: (values: Values) => void;
  onRemove: () => void;
}) {
  const name = String(site[NAME] ?? "");
  const [typed, setTyped] = useState(name);
  const [problem, setProblem] = useState<string | null>(null);

  // The villages find their site by its name, so it changes in one step and never to a name that is taken.
  const rename = () => {
    const next = typed.trim();
    if (!next) setProblem("A site needs a name");
    else if (others.some((o) => sameName(o, next))) setProblem("Another site has this name");
    else {
      setProblem(null);
      if (next !== name) onName(next);
    }
  };
  return (
    <div className="c site" role="group" aria-label={`About ${name}`}>
      <label className="field">
        <span className="field-name">Name of the site</span>
        <input
          className={`i ${problem ? "wrong" : ""}`}
          aria-label={`Name of the site, ${name}`}
          value={typed}
          maxLength={200}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={rename}
        />
        {problem && <span className="problem">{problem}</span>}
      </label>
      <Questions questions={layout.sites} values={site} about={name} onChange={onValues} />
      {isAtDepot(site) && (
        <p className="far at-depot" role="status">
          0 km means that the goods are already at this site. If you don&apos;t know the distance, leave it empty.
        </p>
      )}
      <button type="button" className="q" aria-label={`Remove ${name}`} onClick={onRemove}>
        Remove
      </button>
    </div>
  );
}
