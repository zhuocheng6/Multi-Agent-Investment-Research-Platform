const observers = new WeakMap()

const day = new Intl.DateTimeFormat("en-US", {dateStyle: "medium", timeZone: "UTC"})

function svg(parent, tag, attrs = {}, text = "") {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag)
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
  if (text) element.textContent = text
  parent.append(element)
  return element
}

// Choose a readable grid spacing, anchoring one grid line at the initial $100.
function scale(values) {
  const low = Math.min(100, ...values)
  const high = Math.max(100, ...values)
  const target = Math.max(0.01, (high - low) / 4)
  const power = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 2.5, 5, 10].find(n => n * power >= target) * power
  const min = 100 + Math.floor((low - 100) / step) * step
  const max = 100 + Math.ceil((high - 100) / step) * step
  const pad = step * 0.25
  return {min, max, step, y: v => 14 + 226 * (max + pad - v) / (max - min + 2 * pad)}
}

/** Render adjusted growth of $100. Dates are ISO session dates, never local times. */
export function renderChart(container, lines, currency="USD") {
  const usd = new Intl.NumberFormat("en-US", {style:"currency", currency, maximumFractionDigits:2})
  observers.get(container)?.disconnect()
  container.replaceChildren()
  if (!lines.length) return
  const dates = [...new Set(lines.flatMap(line => line.series.map(p => p.date)))].sort()
  if (dates.length < 2) return
  const times = dates.map(Date.parse)
  const span = times.at(-1) - times[0]
  const shortDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", month: "short", ...(span > 180 * 86400000 ? {year: "2-digit"} : {day: "numeric"})
  })
  const series = lines.map(line => new Map(line.series.map(p => [p.date, p.value])))
  const {min, max, step, y} = scale(lines.flatMap(line => line.series.map(p => p.value)))
  const frame = document.createElement("div")
  frame.style.cssText = "position:relative;height:280px;touch-action:pan-y;cursor:crosshair;outline-offset:3px"
  frame.tabIndex = 0
  frame.setAttribute("role", "slider")
  frame.setAttribute("aria-label", "Growth of 100 "+currency+". Use arrow keys to inspect trading days.")
  frame.setAttribute("aria-valuemin", "0")
  frame.setAttribute("aria-valuemax", dates.length - 1)
  container.append(frame)
  const plot = svg(frame, "svg", {width: "100%", height: 280, "aria-hidden": "true",
    style: "display:block;font:11px system-ui,sans-serif;font-variant-numeric:tabular-nums"})
  const tip = document.createElement("div")
  tip.hidden = true
  tip.setAttribute("aria-hidden", "true")
  tip.style.cssText = `position:absolute;top:18px;background:#152f2e;color:white;
    padding:10px 13px;border-radius:9px;pointer-events:none;font:12px/1.7 system-ui,sans-serif;
    font-variant-numeric:tabular-nums;box-shadow:0 3px 16px #102f3020;white-space:nowrap`
  frame.append(tip)
  const heading = document.createElement("strong")
  tip.append(heading)
  const fields = lines.map(({symbol, color}) => {
    const row = document.createElement("div")
    row.style.cssText = "display:flex;justify-content:space-between;gap:14px;align-items:center"
    const name = document.createElement("span")
    name.textContent = symbol
    name.style.cssText = "padding-left:7px;border-left:3px solid;line-height:1.1"
    name.style.borderColor = color
    const value = document.createElement("span")
    row.append(name, value)
    tip.append(row)
    return value
  })

  let cursor, positions, width, index = dates.length - 1
  function inspect(i, visible = true) {
    if (!cursor) return
    index = i
    heading.textContent = day.format(times[i])
    const readout = series.map((data, j) => {
      const value = data.get(dates[i])
      fields[j].textContent = value == null ? "—" : usd.format(value)
      return lines[j].symbol + " " + (value == null ? "unavailable" : fields[j].textContent)
    })
    frame.setAttribute("aria-valuenow", i)
    frame.setAttribute("aria-valuetext", [heading.textContent, ...readout].join(", "))
    cursor.replaceChildren()
    tip.hidden = !visible
    if (!visible) return
    const x = positions[i]
    svg(cursor, "line", {x1: x, x2: x, y1: 10, y2: 242, stroke: "#718483", "stroke-dasharray": "3 3"})
    series.forEach((data, j) => {
      const v = data.get(dates[i])
      if (v != null) svg(cursor, "circle", {cx: x, cy: y(v), r: 4.5, fill: lines[j].color, stroke: "white", "stroke-width": 2})
    })
    tip.style.left = (x + 12 + tip.offsetWidth < width ? x + 12 : Math.max(0, x - 12 - tip.offsetWidth)) + "px"
  }

  function draw() {
    if (!frame.clientWidth || width === frame.clientWidth) return
    width = frame.clientWidth
    const left = 56, right = width - 8
    positions = times.map(t => left + (t - times[0]) / span * (right - left))
    plot.replaceChildren()
    for (let n = 0; n <= Math.round((max - min) / step); n++) {
      const v = min + n * step
      if (v < 0) continue
      const base = Math.abs(v - 100) < 1e-6
      svg(plot, "line", {x1: left, x2: right, y1: y(v), y2: y(v),
        stroke: base ? "#94a5a0" : "#dee6e2", "stroke-dasharray": base ? "6 4" : "2 4"})
      svg(plot, "text", {x: left - 10, y: y(v) + 4, fill: "#607470", "text-anchor": "end"},
        String(Number(v.toFixed(3))))
    }
    const intervals = Math.max(1, Math.min(7, Math.floor((right - left) / 78), dates.length - 1))
    for (let tick = 0; tick <= intervals; tick++) {
      const i = Math.round(tick / intervals * (dates.length - 1))
      const anchor = tick === 0 ? "start" : tick === intervals ? "end" : "middle"
      svg(plot, "text", {x: positions[i], y: 265, fill: "#607470", "text-anchor": anchor}, shortDate.format(times[i]))
    }
    lines.forEach(({color}, j) => {
      const points = dates.flatMap((d, i) => {
        const value = series[j].get(d)
        return value == null ? [] : [positions[i].toFixed(2) + "," + y(value).toFixed(2)]
      })
      svg(plot, "polyline", {points: points.join(" "), fill: "none", stroke: color,
        "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round"})
      const last = series[j].get(dates.at(-1))
      if (last != null) svg(plot, "circle", {cx: right, cy: y(last), r: 4, fill: color, stroke: "white", "stroke-width": 1.5})
    })
    cursor = svg(plot, "g")
    inspect(index, !tip.hidden)
  }

  function point(event) {
    if (!positions) return
    const x = event.clientX - frame.getBoundingClientRect().left
    inspect(positions.reduce((best, p, i) => Math.abs(p - x) < Math.abs(positions[best] - x) ? i : best, 0))
  }
  frame.onpointermove = point
  frame.onpointerdown = event => { frame.focus({preventScroll: true}); point(event) }
  frame.onpointerleave = event => { if (event.pointerType !== "touch") inspect(index, false) }
  frame.onfocus = () => inspect(index)
  frame.onblur = () => inspect(index, false)
  frame.onkeydown = event => {
    const last = dates.length - 1
    const keys = {ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1,
      ArrowUp: index + 1, Home: 0, End: last, Escape: index}
    if (!Object.hasOwn(keys, event.key)) return
    event.preventDefault()
    inspect(Math.min(last, Math.max(0, keys[event.key])), event.key !== "Escape")
  }
  const observer = new ResizeObserver(draw)
  observers.set(container, observer)
  observer.observe(frame)
  draw()
}
