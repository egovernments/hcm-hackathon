// A working paper: page one is a list to carry, with room to write. Evidence comes after it.
#import "lib.typ": *
#show: base.with(margin: (x: 15mm, top: 14mm, bottom: 16mm), size: 10pt)
#block(width: 100%, fill: head, inset: (x: 11pt, y: 9pt), radius: 2pt, {
  set text(fill: white)
  text(size: 0.9em, [#U.district_action #h(8pt) #D.subtitle_line])
  v(-2pt)
  mark("title", "title")
  par(leading: 0.45em, text(font: title-font, stretch: 75%, size: 18pt * T.scale, weight: "bold", D.title))
})
#v(3pt)
#for b in D.blocks {
  if b.id in T.breaks { pagebreak(weak: true) }
  if b.id == "table-first" {
    v(3pt)
    let extra = b.table.columns.len() - 7
    block(below: 8pt, sticky: true, text(font: title-font, stretch: 75%, weight: "bold", size: 1.35em, fill: head, b.note))
    block(below: 5pt, sticky: true, sentences(b, size: 0.92em))
    tbl(b, heading: false, widths: (1fr, auto, auto, auto, auto) + (auto,) * extra + (27mm, 21mm), row-inset: 7pt)
    legend()
  } else if b.kind == "actions" {
    v(5pt)
    block(breakable: false, {
      text(font: title-font, stretch: 75%, weight: "bold", size: 1.35em, fill: head, b.note)
      for s in b.sentences { par(s.text) }
      for a in b.items { grid(columns: (19pt, 1fr, 38mm), column-gutter: 0pt, inset: (x: 3pt, y: 4pt), stroke: (bottom: 0.4pt + rule), box(width: 9pt, height: 9pt, stroke: 0.9pt + ink2), { mark("sentence", a.what.id); text(weight: "medium", a.what.text); linebreak(); text(size: 0.9em, fill: ink2, a.because.text) }, align(right, text(size: 0.9em, fill: ink2, a.who))) }
    })
  } else if b.kind == "notes" {
    v(6pt)
    block(breakable: false, { mark("notes", b.id); text(weight: "semibold", b.note); for i in range(T.lines) { v(15pt); line(length: 100%, stroke: 0.5pt + rule) }
      v(8pt); grid(columns: (1fr, 1fr), column-gutter: 10mm, [#text(size: 0.9em, fill: ink2, U.signed) #box(width: 1fr, line(length: 100%, stroke: 0.5pt + rule))], [#text(size: 0.9em, fill: ink2, U.date) #box(width: 1fr, line(length: 100%, stroke: 0.5pt + rule))]) })
    if find("table-first") != none { pagebreak(weak: true) }
  } else if b.kind == "chart" {
    if b.id == "chart-cycles" and find("chart-why") != none { grid(columns: (1fr, 1.25fr), column-gutter: 9mm, chart(b), chart(find("chart-why"))) }
    else if b.id != "chart-why" or find("chart-cycles") == none { chart(b) }
  } else if b.kind == "table" { v(7pt); tbl(b) }
  else if b.kind == "method" { v(5pt); block(breakable: false, { text(weight: "semibold", b.note); v(-3pt); sentences(b, size: 0.88em, gap: 0.55em) }) }
  else if b.kind == "list" { list(..b.items.map(i => i.text)) }
  else { if b.note != "" { v(5pt); block(below: 9pt, sticky: true, text(font: title-font, stretch: 75%, weight: "bold", size: 1.35em, fill: head, b.note)) }; sentences(b) }
}
