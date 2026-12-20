import { test } from "node:test"
import assert from "node:assert/strict"

import { eventGlance } from "./glance.js"

const SEEN = [
  { title: "Winter Solstice Community Celebration", date: "2026-12-20", location: "High Falls, NY" },
  { title: "Wes World: 10 Films by Wes Anderson", date: "2026-12-21", location: "Vancouver, Canada" },
  { title: "Later", date: "2027-01-05", location: "NYC" },
  { title: "Gone", date: "2026-12-01", location: "NYC" },
]
const VENUE = [
  { title: "Handmade Cards for Change", date: "2026-12-20", venue: "Barnes & Noble Pittsford", time: "1:00 PM" },
  { title: "Storytime", date: "2026-12-20", venue: "B&N", isChildrens: true },
]

test("upcoming events from both sources, children's events left out, labelled Today/Tomorrow", () => {
  const g = eventGlance(SEEN, VENUE, {}, "2026-12-20")
  assert.equal(g.big, "4")
  assert.deepEqual(g.rows.map((r) => r.label), ["Today", "Today", "Tomorrow"])
  assert.equal(g.rows.find((r) => r.text === "Handmade Cards for Change").note, "Barnes & Noble Pittsford, 1:00 PM")
})

test("a starred event tomorrow comes first on its day and raises a message", () => {
  const g = eventGlance(SEEN, VENUE, { "wes world: 10 films by wes anderson|2026-12-21": {} }, "2026-12-20")
  assert.equal(g.rows[2].text, "★ Wes World: 10 Films by Wes Anderson")
  assert.equal(g.message.text, "Wes World: 10 Films by Wes Anderson (Vancouver, Canada), tomorrow.")
  assert.deepEqual(g.chips, ["1 starred"])
})
