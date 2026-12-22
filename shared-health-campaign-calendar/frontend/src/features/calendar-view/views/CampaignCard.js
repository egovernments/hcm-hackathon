import { DiseaseIcon, Ico } from "../icons";
import { diseaseOf, statusOf } from "../model";
import { OrgBadge, SourceTag, StatusTag } from "../parts";
import { useCalendarText } from "../text";

const CampaignCard = ({ c, today, note, onOpen }) => {
  const { diseaseShort } = useCalendarText();
  const d = diseaseOf(c.disease);
  return (
    <button type="button" className="hcal-card" style={{ "--c": d.colour, "--t": d.tint }} onClick={(e) => onOpen(c.id, e.currentTarget)}>
      <OrgBadge name={c.organisation} size="md" label />
      <span className="hcal-card-body">
        <span className="hcal-card-kicker">
          <DiseaseIcon k={c.disease} size={14} /> {diseaseShort(c.disease)}
          {c.intervention ? ` · ${c.intervention}` : ""}
        </span>
        <strong>{c.name}</strong>
        <span className="hcal-card-note">{note}</span>
        {c.areas?.length > 0 && (
          <span className="hcal-card-meta">
            <Ico name="pin" size={14} /> {c.areas.join(", ")}
          </span>
        )}
      </span>
      <span className="hcal-card-side">
        <SourceTag source={c.source} />
        <StatusTag status={statusOf(c, today)} />
      </span>
    </button>
  );
};

export default CampaignCard;
