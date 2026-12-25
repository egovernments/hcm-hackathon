// A document to read at a desk and quote from. Headings hang in the margin; the text column keeps a readable width.
#import "lib.typ": *
#let hang = 41mm
#show: base.with(margin: (left: 18mm, right: 18mm, top: 20mm, bottom: 20mm), size: 10.2pt, header: context if counter(page).get().first() > 1 { set text(size: 7.5pt, fill: muted); grid(columns: (1fr, auto), U.at(D.kind_word), D.subtitle_line) })
#text(weight: "semibold", fill: head, U.at(D.kind_word)) #h(6pt) #text(fill: muted, D.subtitle_line)
#v(2pt)
#mark("title", "title")
#block(width: 95%, below: 10pt, par(leading: 0.5em, text(font: title-font, stretch: 75%, size: 25pt * T.scale, weight: "bold", D.title)))
#if D.origin != "" { block(below: 8pt, text(fill: ink2, D.origin)) }
#line(length: 100%, stroke: 1.6pt + head)
#v(6pt)
#let body = D.blocks
#let groups = ()
#{
  let cur = (head: none, id: "top", items: ())
  for b in body {
    if b.kind == "heading" { if cur.items.len() > 0 { groups.push(cur) }; cur = (head: b.note, id: b.id, items: ()) } else { cur.items.push(b) }
  }
  if cur.items.len() > 0 { groups.push(cur) }
}
#let put(b) = {
  if b.source_title != "" { block(above: 2pt, below: 8pt, sticky: true, text(size: 0.84em, fill: muted, [#U.quoted: “#b.source_title”#if b.source_note != "" [. #b.source_note]])) }
  if b.kind == "text" and b.id == "summary" { sentences(b, size: 1.1em, gap: 0.95em) }
  else if b.kind == "text" or b.kind == "method" { sentences(b) }
  else if b.kind == "gap" { block(width: 100%, stroke: (paint: muted, dash: "dashed", thickness: 0.7pt), inset: 9pt, { mark("gap", b.id); text(fill: ink2, b.note) }) }
  else if b.kind == "chart" { v(4pt); block(breakable: false, width: 100%, { chart(b); if b.chart.type == "rank" { legend() } }); v(5pt) }
  else if b.kind == "table" { v(4pt); block(breakable: b.table.rows.len() > 18, width: 100%, tbl(b, size: 0.82em)); v(5pt) }
  else if b.kind == "list" { set list(spacing: 0.7em); list(..(b.items.map(i => i.text) + b.sentences.map(s => mark("sentence", s.id) + s.text))) }
  else if b.kind == "actions" {
    for s in b.sentences { par(s.text) }
    mark("table", b.id, extra: (rows: b.items.len()))
    set text(size: 0.92em)
    if b.items.len() > 0 { table(columns: (1.25fr, 1fr, 33mm), stroke: none, inset: (x: 4pt, y: 5pt),
      table.header(repeat: true, ..(U.what, U.because, U.whose).map(x => text(weight: "semibold", fill: ink2, x)), table.hline(stroke: 0.9pt + head)),
      ..b.items.enumerate().map(((n, a)) => (mark("row", b.id, extra: (n: n)) + text(weight: "medium", a.what.text), a.because.text, a.who).map(x => table.cell(breakable: false, stroke: (bottom: 0.4pt + rule), x))).flatten()) }
  }
}
#let wide(b) = b.kind == "table" and b.table.columns.len() > 6
#if T.contents { block(below: 12pt, grid(columns: (hang, 1fr), text(font: title-font, stretch: 75%, weight: "bold", fill: head, U.contents), context { for g in groups.filter(g => g.head != none) { let l = query(label(g.id)); [#g.head #box(width: 1fr, repeat(text(fill: rule, "."))) #if l.len() > 0 { l.first().location().page() } \ ] } })) }
#for g in groups {
  let title = if g.head == none { U.summary } else { g.head }
  let H = [#mark("heading", g.id)#text(font: title-font, stretch: 75%, size: 1.22em, weight: "bold", fill: head, par(leading: 0.4em, title))]
  let first = g.items.first()
  let cut(b) = if b.id in T.breaks { pagebreak(weak: true) }
  if g.id in T.breaks or first.id in T.breaks { pagebreak(weak: true) }
  v(5pt)
  [#metadata(g.id) #label(g.id)]
  // the heading and the first part stay together; later parts flow, wide tables use the whole page
  if wide(first) { H; v(7pt); put(first) } else { block(breakable: first.kind in ("table", "actions"), width: 100%, grid(columns: (hang, 1fr), column-gutter: 5mm, H, put(first))) }
  for b in g.items.slice(1) { cut(b); if wide(b) { put(b) } else { pad(left: hang + 5mm, put(b)) } }
  if g.id != groups.last().id { v(3pt); line(length: 100%, stroke: 0.5pt + rule) }
}
