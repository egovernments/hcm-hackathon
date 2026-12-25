// Shared parts. Colours are ui/shared/tokens.json, theme "digit". Orange means "press this" on screen, so no design uses it. All text arrives as plain strings: data is never read as markup.
#let D = json(bytes(sys.inputs.doc))
#let U = D.ui
#let T = D.tune
#let head = rgb("#0b4b66")
#let ink = rgb("#363636")
#let ink2 = rgb("#505a5f")
#let muted = rgb("#5f6467")
#let rule = rgb("#d6d5d4")
#let pale = rgb("#f3f6f8")
#let blue = rgb("#048bd0")
#let quiet = rgb("#7b858c")
#let tones = (low: rgb("#8f1238"), moderate: rgb("#ad8a00"), high: rgb("#12639f"), no_target: rgb("#66717a"), low_activity: rgb("#7a4bb0"))
#let title-font = "Roboto"
#let sans = "Roboto"

// A mark the layout check reads back: what stands where.
#let mark(kind, id, extra: (:)) = context [#metadata((kind: kind, id: id, page: here().page(), y: here().position().y.pt(), x: here().position().x.pt()) + extra)<mark>]

#let glyph(s, size: 7pt) = {
  let c = tones.at(s, default: muted)
  box(width: size, height: size, baseline: 0.5pt, {
    if s == "low" { polygon(fill: c, (0pt, 0.8pt), (size, 0.8pt), (size / 2, size)) }
    else if s == "moderate" { place(circle(radius: size / 2, stroke: 1pt + c)); place(box(width: size / 2, height: size, clip: true, circle(radius: size / 2, fill: c))) }
    else if s == "high" { circle(radius: size / 2, fill: c) }
    else if s == "no_target" { circle(radius: size / 2 - 0.4pt, stroke: (paint: c, thickness: 0.9pt, dash: "dotted")) }
    else if s == "low_activity" { place(circle(radius: size / 2 - 0.4pt, stroke: 0.9pt + c)); place(dx: size / 2 - 1.2pt, dy: size / 2 - 1.2pt, circle(radius: 1.2pt, fill: c)) }
  })
}
#let word(s) = [#glyph(s)#h(3pt)#U.at(s)]

#let base(doc, margin: (x: 20mm, top: 20mm, bottom: 20mm), size: 10pt, header: none) = {
  set document(title: D.title, author: "Report writer", keywords: (U.synthetic,))
  set text(font: (sans, "Fira Sans", "DejaVu Sans"), size: size * T.scale, fill: ink, lang: D.lang, number-type: "lining", hyphenate: false)
  set par(leading: 0.62em, spacing: 0.85em, justify: false)
  set page(paper: "a4", margin: margin, header: header, footer: context {
    set text(size: 7.5pt, fill: muted)
    line(length: 100%, stroke: 0.5pt + rule)
    v(-5pt)
    grid(columns: (1fr, auto), align: (left, right),
      [#text(weight: "semibold", fill: if D.approved == "" { rgb("#7d0f30") } else { head }, if D.approved == "" { U.draft } else { D.approved }) #h(5pt) #U.synthetic #h(5pt) #D.version_word #h(5pt) #D.data_to #if U.native != "" [#h(5pt) #U.native]],
      [#U.page #counter(page).display() #U.of #counter(page).final().first()])
  })
  doc
}

// Sentences about one finding make one paragraph.
#let sentences(b, size: auto, gap: 0.75em, flow: false) = {
  let groups = ()
  for s in b.sentences {
    let key = (s.kind == "note", if flow and s.kind != "note" { "" } else { s.finding })
    if groups.len() > 0 and groups.last().key == key and (key.at(1) != none) { groups.last().items.push(s) } else { groups.push((key: key, items: (s,))) }
  }
  for g in groups {
    let body = g.items.map(s => mark("sentence", s.id) + if s.kind == "note" { text(fill: ink2, s.text) } else { s.text }).join(" ")
    par(spacing: gap, if size == auto { body } else { text(size: size, body) })
  }
}

#let chart-head(b) = {
  mark("chart", b.id, extra: (series: b.chart.at("series", default: ())))
  let own = b.title != none
  if own or b.note != "" { block(below: 7pt, sticky: true, text(weight: "semibold", size: 1.02em, if own { b.title.text } else { b.note })) }
  if own and b.note != b.title.text { block(above: 0pt, below: 7pt, sticky: true, text(size: 0.84em, fill: muted, b.note)) }
}

// Bars against a dashed target line. One quiet colour; the bar the text talks about is the strong one.
#let rank(b, row: 15pt) = block(breakable: false, width: 100%, {
  chart-head(b)
  layout(area => {
    let rows = b.chart.rows
    let rh = row * T.chart
    let fs = 0.88em
    let names = rows.map(r => measure(text(size: fs, weight: "semibold", r.name)).width)
    let nw = calc.min(calc.max(..names) + 6pt, area.width * 0.42)
    let sw = calc.max(..rows.map(r => measure(text(size: fs, weight: "semibold", r.shown)).width))
    let vw = sw + calc.max(..rows.map(r => measure(text(size: fs, word(r.status))).width)) + 14pt
    let bw = area.width - nw - vw
    let top = calc.max(1.0, ..rows.map(r => r.value)) * 1.02
    let any = rows.any(r => r.mark)
    let tx = nw + bw * (b.chart.target / top)
    box(width: area.width, height: rh * rows.len() + 13pt, {
      for (i, r) in rows.enumerate() {
        let y = 13pt + i * rh
        place(dy: y, box(width: nw - 5pt, height: rh, align(right + horizon, text(size: fs, weight: if r.mark { "semibold" } else { "regular" }, r.name))))
        place(dx: nw, dy: y + rh * 0.18, rect(width: bw * r.value / top, height: rh * 0.64, radius: (right: 2pt), fill: if r.mark or not any { blue } else { quiet }))
        place(dx: nw + bw + 6pt, dy: y, box(height: rh, align(left + horizon, text(size: fs)[#box(width: sw, align(right, text(weight: "semibold", r.shown)))#h(6pt)#text(fill: ink2, word(r.status))])))
      }
      place(dx: nw, dy: 13pt, line(angle: 90deg, length: rh * rows.len(), stroke: 0.6pt + muted))
      place(dx: tx, dy: 11pt, line(angle: 90deg, length: rh * rows.len() + 2pt, stroke: (paint: ink2, thickness: 1.1pt, dash: "dashed")))
      let lab = text(size: 0.8em, fill: ink2, b.chart.target_label + " " + D.full)
      place(dx: calc.min(tx - measure(lab).width / 2, area.width - measure(lab).width), dy: 0pt, lab)
    })
  })
})

#let cols(b, height: 92pt) = block(breakable: false, width: 100%, {
  chart-head(b)
  layout(area => {
    let rows = b.chart.rows
    let H = height * T.chart
    let top = calc.max(1.0, ..rows.map(r => r.value)) * 1.0
    let lab = text(size: 0.8em, fill: ink2, b.chart.target_label + " " + D.full)
    let right = measure(lab).width + 6pt
    let w = (area.width - right) / rows.len()
    let bw = calc.min(34pt, w * 0.5)
    let yy(v) = 14pt + H * (1 - v / top)
    box(width: area.width, height: H + 30pt, {
      for (i, r) in rows.enumerate() {
        let x = i * w + (w - bw) / 2
        place(dx: x, dy: yy(r.value), rect(width: bw, height: H * r.value / top, radius: (top: 2pt), fill: blue))
        place(dx: i * w, dy: 14pt + H + 4pt, box(width: w, align(center, text(size: 0.88em, r.name))))
        place(dx: x, dy: calc.max(yy(r.value), if r.value > b.chart.target { yy(b.chart.target) } else { 0pt }) + 4pt, box(width: bw, align(center, text(size: 0.84em, weight: "semibold", fill: white, r.shown))))
      }
      place(dy: 14pt + H, line(length: area.width - right, stroke: 0.6pt + muted))
      place(dy: yy(b.chart.target), line(length: area.width - right, stroke: (paint: ink2, thickness: 1.1pt, dash: "dashed")))
      place(dx: area.width - right + 5pt, dy: yy(b.chart.target) - 4pt, lab)
    })
  })
})

// Days. A gap between cycles is a gap in the line, not a slope.
#let days(b, height: 96pt) = block(breakable: false, width: 100%, {
  chart-head(b)
  layout(area => {
    let rows = b.chart.rows
    let H = height * T.chart
    let lo = calc.max(0, calc.floor((calc.min(..rows.map(r => r.value)) - 0.05) * 10) / 10)
    let hi = calc.max(1.0, ..rows.map(r => r.value)) + 0.03
    let gut = 30pt
    let W = area.width - gut - 8pt
    let xmax = rows.last().x
    let X(v) = gut + 6pt + (W - 14pt) * v / calc.max(xmax, 1)
    let Y(v) = 12pt + H * (hi - v) / (hi - lo)
    box(width: area.width, height: H + 32pt, {
      let t = lo
      while t <= hi {
        place(dx: gut, dy: Y(t), line(length: W, stroke: 0.4pt + rule))
        if calc.abs(t - 1.0) > 0.001 { place(dx: 0pt, dy: Y(t) - 4pt, box(width: gut - 5pt, align(right, text(size: 0.78em, fill: muted, str(calc.round(t * 100)) + D.full.slice(3))))) }
        t += 0.1
      }
      place(dx: gut, dy: Y(1.0), line(length: W, stroke: (paint: ink2, thickness: 1.1pt, dash: "dashed")))
      place(dx: 0pt, dy: Y(1.0) - 4pt, box(width: gut - 5pt, align(right, text(size: 0.78em, fill: ink2, weight: "semibold", D.full))))
      place(dx: gut + 3pt, dy: Y(1.0) - 11pt, text(size: 0.78em, fill: ink2, b.chart.target_label))
      let runs = rows.map(r => r.run).dedup()
      for k in runs {
        let rs = rows.filter(r => r.run == k)
        for i in range(rs.len() - 1) { place(line(start: (X(rs.at(i).x), Y(rs.at(i).value)), end: (X(rs.at(i + 1).x), Y(rs.at(i + 1).value)), stroke: (paint: blue, thickness: 2pt, cap: "round"))) }
        for r in rs { place(dx: X(r.x) - 2.6pt, dy: Y(r.value) - 2.6pt, circle(radius: 2.6pt, fill: blue, stroke: 1pt + white)) }
        let a = rs.first()
        let z = rs.last()
        place(dx: X(a.x) - 30pt, dy: 12pt + H + 5pt, box(width: 90pt, align(if a.x == 0 { left } else { center }, pad(left: if a.x == 0 { 24pt } else { 0pt }, right: if a.x == 0 { 0pt } else { 30pt }, text(size: 0.8em, a.name)))))
        if rs.len() > 3 { place(dx: X(z.x) - 60pt, dy: 12pt + H + 17pt - if runs.len() == 1 { 12pt } else { 0pt }, box(width: 66pt, align(right, text(size: 0.8em, z.name)))) }
        if k == runs.last() {
          place(dx: X(a.x) - if a.x == 0 { 3pt } else { 24pt }, dy: Y(a.value) + if a.value > 0.92 { 6pt } else { -15pt }, box(width: 48pt, align(if a.x == 0 { left } else { center }, text(size: 0.84em, weight: "semibold", a.shown))))
          place(dx: X(z.x) - 40pt, dy: Y(z.value) + 5pt, box(width: 46pt, align(right, text(size: 0.84em, weight: "semibold", z.shown))))
        }
      }
    })
  })
})

#let bars(b, row: 14.5pt) = block(breakable: false, width: 100%, {
  chart-head(b)
  layout(area => {
    let rows = b.chart.rows
    let rh = row * T.chart
    let nw = calc.min(calc.max(..rows.map(r => measure(text(size: 0.88em, r.name)).width)) + 6pt, area.width * 0.42)
    let vw = calc.max(..rows.map(r => measure(text(size: 0.88em, weight: "semibold", r.shown)).width)) + 8pt
    let bw = area.width - nw - vw
    let top = calc.max(..rows.map(r => r.value))
    box(width: area.width, height: rh * rows.len(), {
      for (i, r) in rows.enumerate() {
        let y = i * rh
        let w = bw * r.value / top
        place(dy: y, box(width: nw - 5pt, height: rh, align(right + horizon, text(size: 0.88em, r.name))))
        place(dx: nw, dy: y + rh * 0.18, rect(width: calc.max(w, 1pt), height: rh * 0.64, radius: (right: 2pt), fill: blue))
        place(dx: nw + w + 5pt, dy: y, box(height: rh, align(horizon, text(size: 0.88em, weight: "semibold", r.shown))))
      }
      place(dx: nw, line(angle: 90deg, length: rh * rows.len(), stroke: 0.6pt + muted))
    })
  })
})

#let chart(b) = if b.chart.type == "rank" { rank(b) } else if b.chart.type == "cols" { cols(b) } else if b.chart.type == "line" { days(b) } else { bars(b) }

// Tables: the heading row repeats, rows never split.
#let tbl(b, widths: auto, size: 0.86em, heading: true, row-inset: 3.6pt) = {
  let c = b.table.columns
  mark("table", b.id, extra: (rows: b.table.rows.len()))
  if heading and b.note != "" { block(below: 6pt, sticky: true, text(weight: "semibold", size: 1.02em, b.note)) }
  set text(size: size)
  let draw(ws) = table(columns: ws, stroke: none, inset: (x: 4pt, y: row-inset * T.scale), align: (i, j) => (if c.at(i).at("num", default: 0) == 1 { right } else { left }) + horizon,
    table.header(repeat: true, ..c.map(x => table.cell(align: (if x.at("num", default: 0) == 1 { right } else { left }) + bottom, text(weight: "semibold", fill: ink2, x.label))), table.hline(stroke: 0.9pt + head)),
    ..b.table.rows.enumerate().map(((n, r)) => r.cells.enumerate().map(((i, x)) => {
      let st = x.at("status", default: none)
      let body = if i == 0 { mark("row", b.id, extra: (n: n)) + text(weight: "medium", x.text) } else if st != none and st in tones { box[#glyph(st)#h(3pt)#x.text] } else { text(number-width: "tabular", x.text) }
      table.cell(breakable: false, stroke: (bottom: 0.4pt + rule), fill: if c.at(i).at("blank", default: 0) == 1 { pale }, body)
    })).flatten())
  // the first column takes what is left, unless nothing is left: then every column shrinks alike
  if widths != auto { draw(widths) } else { layout(a => if measure(draw((auto,) * c.len())).width < a.width { draw((1fr,) + (auto,) * (c.len() - 1)) } else { draw((auto,) * c.len()) }) }
}

#let legend() = block(above: 5pt, text(size: 0.8em, fill: muted, U.legend))
#let find(id) = D.blocks.find(b => b.id == id)
