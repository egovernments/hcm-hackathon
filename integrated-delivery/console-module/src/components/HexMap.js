import React, { useMemo, useState } from "react";
import { useFrame } from "../screen";
import { cellLines, mapShapes } from "../logic";

export { cellLines };

/* The grid, drawn from cell outlines only: no base map and no household positions. */
const HexMap = ({ cells, single, picked, onPick }) => {
  const { name } = useFrame();
  const [tip, setTip] = useState(null);
  const shapes = useMemo(() => mapShapes(cells), [cells]);
  if (!shapes) return <p className="idel-muted">No cells to show.</p>;
  return (
    <div className="idel-map">
      <svg viewBox={`0 0 ${shapes.W} ${shapes.H}`} role="group"
        aria-label="Grid cells in the area, shaded by how many programmes cover each one. Choose a cell for its details. The table beside the map gives the same figures.">
        {shapes.polygons.map(({ cell: c, points }) => {
          const lines = cellLines(c, name);
          return (
            <polygon key={c.cell} points={points} tabIndex={0} role="button" aria-pressed={c.cell === picked}
              className={c.cell === picked ? "idel-picked" : undefined}
              fill={single ? "var(--seq2)" : `var(--seq${Math.min(c.programmes.length, 3)})`}
              aria-label={lines.join(". ")}
              onMouseMove={(e) => setTip({ lines, x: e.clientX, y: e.clientY })}
              onMouseLeave={() => setTip(null)}
              onClick={() => onPick(c.cell)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(c.cell); } }} />
          );
        })}
      </svg>
      {tip ? (
        <div className="idel-tip" style={{ left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - 300)), top: Math.min(tip.y + 14, window.innerHeight - 120) }}>
          {tip.lines.map((l, i) => <div key={i} style={i ? undefined : { fontWeight: 700 }}>{l}</div>)}
        </div>
      ) : null}
    </div>
  );
};

export default HexMap;
