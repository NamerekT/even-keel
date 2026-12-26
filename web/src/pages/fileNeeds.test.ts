// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { needsMore } from './fileNeeds.js'

it.each([
  '<img src="chart.png">',
  '<img src="data:image/png;base64,AA" srcset="chart@2x.png 2x">',
  '<link rel="stylesheet" href="report.css">',
  '<script src="https://cdn.example.com/chart.js"></script>',
  '<video poster="first.png"></video>',
  '<object data="plan.svg"></object>',
  '<svg><use href="icons.svg#ship"/></svg>',
  '<style>@import "base.css";</style>',
  '<style>body { background: url( "sea.png" ) }</style>',
  '<p style="background:url(sea.png)">x</p>',
  '<script>fetch("data.json").then(draw)</script>',
  '<script type="module">import { draw } from "./draw.js"</script>',
  '<script>const shot = document.createElement("img"); shot.src = name</script>',
])('loads from beside it or the network: %s', (html) => expect(needsMore(`<!doctype html><title>Report</title>${html}`)).toBe(true))

it.each([
  '<h1>Report</h1><a href="https://example.com/more.css">more</a>',
  '<img src="data:image/png;base64,AA"><img src="">',
  '<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="a"/></defs><use href="#a"/></svg>',
  '<style>p { fill: url(#sea); background: url("data:image/svg+xml,x") }</style>',
  '<link rel="canonical" href="https://example.com/">',
  '<pre>fetch("data.json")</pre><script>document.title = "import of goods"; if (node.src === "") stop()</script>',
  '<script type="application/json">{"note": "fetch(1)"}</script>',
])('has all it needs inside: %s', (html) => expect(needsMore(`<!doctype html><title>Report</title>${html}`)).toBe(false))
