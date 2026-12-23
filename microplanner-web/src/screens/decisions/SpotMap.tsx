// The map of one question: the spot it is about, the places around it, and the houses when they are the reason.

import { useContext, useMemo } from "react";
import { api } from "../../api/client";
import type { Issue, Location, MapPoints } from "../../api/types";
import { useLoad } from "../../components/ui";
import { housesNear, type Spot } from "../../lib/questions";
import { mapWords } from "../../lib/reasons";
import { PlanMap } from "../plan/PlanMap";
import { PlacesOnMap } from "../plan/PositionFields";
import { BuildingsCredit } from "./buildingsCredit";

export function SpotMap({
  planId,
  issue,
  places,
  spot,
}: {
  planId: string;
  issue: Issue;
  places: Location[];
  spot: Spot | null;
}) {
  const world = useContext(PlacesOnMap);
  const credit = useContext(BuildingsCredit);
  const near = useMemo(() => (credit ? housesNear(issue, places) : null), [credit, issue, places]);
  // Without the houses the map still says where it is, so an error here is not shown.
  const houses = useLoad<MapPoints | null>(
    () => (near ? api.buildingPoints(planId, near) : Promise.resolve(null)),
    [planId, near],
  );
  if (!spot) return null;
  const words = mapWords(issue.rule);
  return (
    <figure className="spot">
      <figcaption>
        <strong>Map: {words.title.charAt(0).toLowerCase() + words.title.slice(1)}.</strong> {words.help}
      </figcaption>
      <PlanMap
        places={places}
        outlines={world?.outlines ?? []}
        points={houses.data}
        buildingsCredit={credit}
        height={320}
        spot={spot}
        spotLabel={words.ring}
      />
    </figure>
  );
}
