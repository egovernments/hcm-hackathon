// One page, read standing up. The answer is the title. The right column holds only what needs a decision.
#import "lib.typ": *
#show: base.with(margin: (x: 18mm, top: 15mm, bottom: 17mm), size: 11pt)
#block(width: 100%, below: 10pt, grid(columns: (1fr, auto), text(size: 0.9em, weight: "semibold", fill: head, U.minister_brief), text(size: 0.9em, fill: muted, D.subtitle_line)))
#line(length: 100%, stroke: 1.6pt + head)
#v(4pt)
#mark("title", "title")
#block(width: 92%, below: 14pt, par(leading: 0.5em, text(font: title-font, stretch: 75%, size: 24pt * T.scale, weight: "bold", D.title)))
#let story = find("story")
#let act = find("actions")
#if act == none {
  for b in D.blocks { if b.kind == "list" { list(..b.items.map(i => i.text)) } else { sentences(b, size: 12pt) } }
} else {
  grid(columns: (1fr, 62mm), column-gutter: 9mm, {
    sentences(story, size: 1.16em, gap: 1em)
    for id in ("chart-areas", "chart-cycles") { let b = find(id); if b != none { v(13pt * T.scale); chart(b) } }
    if find("chart-areas") != none { legend() }
  }, {
    mark("panel", "actions")
    block(fill: pale, inset: 11pt, width: 100%, breakable: false, {
      text(font: title-font, stretch: 75%, size: 1.35em, weight: "bold", fill: head, act.note)
      for s in act.sentences { par(s.text) }
      for (i, a) in act.items.enumerate() {
        v(if i == 0 { 3pt } else { 5pt })
        if i > 0 { line(length: 100%, stroke: 0.5pt + rule); v(1pt) }
        mark("sentence", a.what.id)
        par(spacing: 0.55em, text(weight: "semibold", a.what.text))
        par(spacing: 0.55em, text(size: 0.9em, fill: ink2, a.because.text))
        par(spacing: 0.55em, text(size: 0.86em, fill: muted, [#U.whose#D.colon #a.who]))
      }
    })
  })
  // Across the page, under the charts: what to keep in mind on the left, how it was counted on the right.
  let c = find("careful")
  let m = find("method")
  let small(name, b) = { text(weight: "semibold", size: 0.92em, name); v(-3pt); sentences(b, size: 0.86em, gap: 0.6em) }
  let parts = (if c != none { small(c.note, c) }, if m != none { small(U.method, m) }).filter(p => p != none)
  if parts.len() > 0 {
    v(12pt * T.scale)
    line(length: 100%, stroke: 0.5pt + rule)
    v(2pt)
    grid(columns: (1fr,) * parts.len(), column-gutter: 9mm, ..parts)
  }
}
