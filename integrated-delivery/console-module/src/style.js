/* Styles for the parts DIGIT has no component for: tables with lists in cells, the hexagon grid, meters,
   the phone-width visit list. Every rule is under .idel and every class starts with idel-, so nothing
   here reaches the rest of the console. Colours are DIGIT's light-theme tokens. */
export const CSS = `
.idel { --surface:#FFFFFF; --surface-2:#FAFAFA; --line:#D6D5D4; --text:#363636; --heading:#0B0C0C; --muted:#6B6B6B;
  --accent:#C84C0E; --header:#0B4B66; --p1:#048BD0; --p2:#EA8A3B; --p3:#8E29BF;
  --seq0:#E3E8EA; --seq1:#C2D9E2; --seq2:#5F97AE; --seq3:#0B4B66;
  --good:#00703C; --warn:#9E5F00; --bad:#B91900; --info:#0057BD; --info-bg:#DEEFFF; --bad-bg:#FFF5F4;
  color:var(--text); font-family:Roboto, "Helvetica Neue", Arial, sans-serif; font-size:16px; line-height:1.5; }
.idel *, .idel *::before, .idel *::after { box-sizing:border-box; }
.idel .idel-app { padding:0 1.5rem 2rem; max-width:1280px; }
.idel .idel-crumbs { margin:1rem 1.5rem 0; }
.idel .digit-header-content.idel-title { text-align:left; margin:0; max-width:none; width:auto; }
.idel .idel-title h1 { font-family:"Roboto Condensed", Roboto, Arial, sans-serif; font-weight:700; font-size:2.5rem; line-height:1.15; color:var(--heading); margin:0; }
.idel .idel-title h1:focus, .idel .idel-title h1:focus-visible { outline:none !important; box-shadow:none !important; }
.idel h2.idel-h2 { font-family:"Roboto Condensed", Roboto, Arial, sans-serif; font-weight:700; font-size:1.5rem; line-height:1.25; color:var(--heading); margin:0 0 .75rem; }
.idel p { margin:0 0 .6rem; }
.idel .idel-muted { color:var(--muted); }
.idel .idel-small { font-size:.875rem; }
.idel .idel-strong { font-weight:700; color:var(--heading); }
.idel .idel-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }

.idel .idel-head { display:flex; gap:.75rem 1.5rem; align-items:center; flex-wrap:wrap; margin:.75rem 0 .5rem; }
.idel .idel-head-right { margin-left:auto; display:flex; gap:.5rem; align-items:center; flex-wrap:wrap; }
.idel .idel-updated { font-size:.8125rem; color:var(--muted); white-space:nowrap; }
.idel .idel-tabs { display:flex; flex-wrap:wrap; border-bottom:1px solid var(--line); margin:0 0 .75rem; }
.idel .idel-tabs a { padding:.6rem 1rem .5rem; color:var(--text); text-decoration:none; border-bottom:4px solid transparent; font-weight:500; }
.idel .idel-tabs a:hover { color:var(--accent); }
.idel .idel-tabs a[aria-current="page"] { border-bottom-color:var(--accent); color:var(--accent); font-weight:700; }
.idel a:focus-visible, .idel select:focus-visible, .idel polygon:focus-visible, .idel .idel-scroll:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
.idel .idel-source { color:var(--muted); font-size:.875rem; margin:0 0 1rem; }
.idel .idel-error { background:var(--bad-bg); border-left:4px solid var(--bad); color:var(--bad); padding:.75rem 1rem; border-radius:4px; margin:0 0 1rem; display:flex; gap:.75rem; align-items:center; flex-wrap:wrap; }
.idel .idel-bar { position:fixed; top:0; left:0; height:3px; width:0; background:#F47738; z-index:10000; opacity:0; }
.idel .idel-bar.idel-on { opacity:1; width:85%; transition:width 8s cubic-bezier(.1,.7,.1,1); }
@media (prefers-reduced-motion: reduce) { .idel .idel-bar.idel-on { transition:none; } }
.idel .idel-loading { color:var(--muted); padding:2rem 0; }

.idel .idel-card.digit-card-component { margin:0 0 1.5rem; max-width:none; width:auto; display:block; }
.idel .idel-grid2 { display:grid; grid-template-columns:minmax(280px, 400px) 1fr; gap:1.5rem; align-items:start; }
.idel .idel-gridmap { display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 1.5fr); gap:1.5rem; align-items:start; }
.idel .idel-grid2 > *, .idel .idel-gridmap > * { min-width:0; }
@media (max-width: 1000px) { .idel .idel-grid2 { grid-template-columns:1fr; } }
@media (max-width: 1200px) { .idel .idel-gridmap { grid-template-columns:1fr; } }

.idel .idel-field { margin-bottom:1rem; }
.idel .idel-label { display:block; color:var(--heading); margin-bottom:.25rem; }
.idel .idel-row { display:flex; gap:1rem; flex-wrap:wrap; align-items:flex-end; }
.idel .idel-row .idel-field { flex:1 1 9rem; min-width:0; }
.idel fieldset.idel-areas { border:0; padding:0; margin:0 0 1rem; min-width:0; }
.idel fieldset.idel-areas legend { padding:0; margin-bottom:.4rem; color:var(--heading); }
.idel .idel-fieldnote { color:var(--bad); font-size:.875rem; margin:0 0 .5rem; }
.idel .idel-fieldnote:empty { display:none; }
.idel form .idel-submit { margin-top:.5rem; }
.idel select.idel-select { font:inherit; color:var(--heading); max-width:100%; min-height:2.5rem; padding:0 .75rem; border:1px solid #505A5F; border-radius:0; background:var(--surface); }
.idel .digit-text-input-field, .idel .digit-dropdown-employee-select-wrap { max-width:100%; }

.idel .idel-tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:1.5rem; margin-bottom:1.5rem; }
.idel .idel-tile.digit-card-component { margin:0; padding:1rem 1.25rem; max-width:none; width:auto; display:block; }
.idel .idel-tile-name { font-size:.875rem; color:var(--muted); display:flex; align-items:center; gap:.4rem; }
.idel .idel-tile-value { font-family:"Roboto Condensed", Roboto, Arial, sans-serif; font-size:2rem; font-weight:700; line-height:1.25; color:var(--heading); }
.idel .idel-tile-sub { font-size:.875rem; color:var(--muted); }
.idel .idel-meter { height:6px; background:var(--seq0); margin-top:.5rem; overflow:hidden; }
.idel .idel-meter > span { display:block; height:100%; background:var(--header); }
.idel .idel-meter > span.idel-reserved { background:var(--warn); }

.idel .idel-dot { width:.75rem; height:.75rem; border-radius:50%; display:inline-block; flex:none; }
.idel .idel-chip { display:inline-flex; align-items:center; gap:.4rem; padding:.1rem .6rem; border:1px solid var(--line); border-radius:999px; background:var(--surface-2); font-size:.875rem; max-width:100%; margin:0 .25rem .15rem 0; }
.idel .idel-tags { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; }
.idel .idel-seg { display:inline-flex; flex-wrap:wrap; border:1px solid var(--accent); background:var(--surface); margin:0 0 1.5rem; }
.idel .idel-seg button { font:inherit; min-height:2.5rem; padding:0 1rem; border:0; border-radius:0; background:transparent; color:var(--text); cursor:pointer; display:inline-flex; gap:.4rem; align-items:center; }
.idel .idel-seg button:hover { box-shadow:inset 0 -2px 0 var(--accent); }
.idel .idel-seg button[aria-pressed="true"] { background:var(--accent); color:#fff; font-weight:700; box-shadow:none; }
.idel .idel-seg button[aria-pressed="true"] .idel-dot { outline:2px solid #fff; }
.idel .idel-seg button:focus-visible { outline:2px solid var(--heading); outline-offset:-3px; }

.idel .idel-scroll { overflow-x:auto; }
.idel table.idel-table { border-collapse:collapse; width:100%; font-size:1rem; border:1px solid var(--line); }
.idel .idel-table th, .idel .idel-table td { text-align:left; padding:.75rem; border-bottom:1px solid var(--line); vertical-align:top; min-width:0; width:auto; height:auto; white-space:normal; }
.idel .idel-table th { background:#EEEEEE; color:var(--heading); font-weight:700; }
.idel .idel-table tbody tr:nth-child(even) { background:var(--surface-2); }
.idel .idel-table .idel-num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.idel .idel-table .idel-nowrap { white-space:nowrap; }
.idel ul.idel-plain { margin:0; padding-left:1.1rem; list-style:disc; }
.idel td ul.idel-plain { min-width:12rem; }
.idel .idel-gridmap .idel-table { font-size:.9375rem; }
.idel .idel-gridmap .idel-table th, .idel .idel-gridmap .idel-table td { padding:.6rem .5rem; }
.idel .idel-gridmap td:first-child { white-space:nowrap; }
.idel .idel-gridmap td ul.idel-plain { min-width:8rem; }

.idel .idel-map svg { width:100%; height:auto; display:block; }
.idel .idel-map polygon { stroke:var(--surface); stroke-width:1.5; cursor:pointer; }
.idel .idel-map polygon:hover, .idel .idel-map polygon:focus { stroke:var(--accent); stroke-width:2.5; outline:none; }
.idel .idel-map polygon.idel-picked { stroke:var(--accent); stroke-width:3; }
.idel .idel-legend { display:flex; gap:1rem; flex-wrap:wrap; font-size:.875rem; color:var(--muted); margin-top:.75rem; }
.idel .idel-legend span { display:inline-flex; align-items:center; gap:.4rem; }
.idel .idel-swatch { width:1rem; height:1rem; display:inline-block; }
.idel .idel-tip { position:fixed; z-index:10000; pointer-events:none; background:var(--heading); color:#fff; padding:.5rem .75rem; border-radius:4px; font-size:.8125rem; max-width:280px; line-height:1.4; }
.idel .idel-pickedcell { margin-top:.75rem; padding:.6rem .75rem; background:var(--surface-2); border:1px solid var(--line); font-size:.875rem; overflow-wrap:anywhere; }

.idel .idel-empty { background:var(--info-bg); border-left:4px solid var(--info); padding:1rem 1.25rem; margin-bottom:1.5rem; }
.idel .idel-empty p { margin-bottom:.75rem; color:var(--heading); }
.idel .idel-empty p:last-child { margin-bottom:0; }
.idel a.idel-linkbutton { display:inline-flex; align-items:center; min-height:2.5rem; padding:0 1.5rem; text-decoration:none; font-weight:500; background:var(--accent); color:#fff; box-shadow:inset 0 -2px 0 var(--heading); }

/* Worker screen: phone width */
.idel .idel-phone { max-width:430px; margin:0 auto; }
.idel .idel-progress { background:var(--surface); border-radius:4px; box-shadow:0 1px 2px rgba(0,0,0,.16); padding:.75rem 1rem; margin-bottom:1rem; position:sticky; top:0; z-index:4; }
.idel .idel-visit { background:var(--surface); border-radius:4px; box-shadow:0 1px 2px rgba(0,0,0,.16); padding:1rem; margin-bottom:1rem; }
.idel .idel-visit h3 { font-family:"Roboto Condensed", Roboto, Arial, sans-serif; font-weight:700; color:var(--heading); margin:0 0 .25rem; font-size:1.25rem; display:flex; gap:.5rem; align-items:center; flex-wrap:wrap; }
.idel .idel-visit.idel-next { border-left:4px solid var(--good); }
.idel .idel-visit.idel-finished { box-shadow:none; border:1px solid var(--line); background:var(--surface-2); }
.idel .idel-visit.idel-finished h3 { color:var(--muted); }
.idel .idel-order { width:1.75rem; height:1.75rem; border-radius:50%; background:var(--header); color:#fff; display:inline-flex; align-items:center; justify-content:center; font:700 .875rem Roboto, Arial, sans-serif; flex:none; }
.idel .idel-task { border-top:1px solid var(--line); padding:.75rem 0 .25rem; margin-top:.75rem; }
.idel .idel-what { font-weight:700; color:var(--heading); margin:.3rem 0 0; }
.idel .idel-actions { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; margin-top:.5rem; }
.idel .idel-actions select.idel-select, .idel .idel-actions button { min-height:44px; }
.idel .idel-pick { background:var(--info-bg); border-left:4px solid var(--info); padding:.5rem .75rem; font-size:.875rem; margin-top:.5rem; }
@media (max-width: 560px) {
  /* The console shell keeps 72px of padding on the left and 24px on the right at phone width, which leaves a
     third of the screen empty. Inside the shell only, most of it is taken back. */
  .digit-home-main .digit-home-app-wrapper .idel { margin-left:-4rem; margin-right:-1rem; }
  .idel .idel-app { padding:0 .75rem 2rem; }
  .idel .idel-crumbs { margin:.75rem .75rem 0; }
  .idel .idel-title h1 { font-size:2rem; }
  .idel .idel-head-right { margin-left:0; }
  .idel .idel-tabs a { padding:.5rem .6rem .4rem; }
  .idel .idel-card.digit-card-component { padding:1rem; }
}
`;
