// The Front Desk card (pi-ops/hub, :8036; fleet-docs/FRONT-DESK.md): Event
// Watch at a glance, from seen-events.json, venue-events.json and
// interested.json. Read-only.

import { readFile } from "node:fs/promises"
import path from "node:path"
import { makeKeyFn } from "radar-kit/seenStore"
import { KEY_FIELDS } from "../markKey.mjs"

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const keyOf = makeKeyFn(KEY_FIELDS)

export function localDay(date = new Date(), timeZone = "America/New_York") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

function label(ymd, today) {
  if (ymd === today) return "Today"
  if (ymd === addDays(today, 1)) return "Tomorrow"
  const [y, m, d] = ymd.split("-").map(Number)
  if (ymd <= addDays(today, 6)) return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}`
  return `${MONTHS[m - 1]} ${d}`
}

// seen: seen-events.json; venue: venue-events.json's events (local venues, with a time)
export function eventGlance(seen, venue, interested, today) {
  const all = [
    ...(Array.isArray(seen) ? seen : []).map((e) => ({ title: e.title, date: e.date, where: e.location, key: keyOf(e) })),
    ...(Array.isArray(venue) ? venue : []).filter((e) => !e.isChildrens).map((e) => ({ title: e.title, date: e.date, where: [e.venue, e.time].filter(Boolean).join(", "), key: keyOf(e) })),
  ].filter((e) => e.title && DAY_RE.test(String(e.date || "")) && e.date >= today)
  const starred = (e) => Boolean(interested && interested[e.key])
  all.sort((a, b) => a.date.localeCompare(b.date) || Number(starred(b)) - Number(starred(a)))
  const rows = all.slice(0, 3).map((e) => ({ label: label(e.date, today), text: `${starred(e) ? "★ " : ""}${e.title}`, note: e.where || undefined }))
  const soon = all.find((e) => starred(e) && e.date <= addDays(today, 1))
  const nStarred = all.filter(starred).length
  return {
    v: 1,
    big: String(all.length),
    bigLabel: "upcoming events",
    rows,
    labelStyle: "column",
    chips: nStarred ? [`${nStarred} starred`] : [],
    message: soon ? { text: `${soon.title}${soon.where ? ` (${soon.where})` : ""}, ${soon.date === today ? "today" : "tomorrow"}.`, until: soon.date } : undefined,
    link: { text: "All events" },
  }
}

export function createGlanceRoute(repoDir, { now = () => new Date() } = {}) {
  const read = async (f, fallback) => {
    try {
      return JSON.parse(await readFile(path.join(repoDir, f), "utf8"))
    } catch {
      return fallback
    }
  }
  return {
    method: "GET",
    path: "/api/glance",
    handler: async ({ res }) => {
      const venue = await read("venue-events.json", {})
      const body = JSON.stringify(eventGlance(await read("seen-events.json", []), venue.events, await read("interested.json", {}), localDay(now())))
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
      res.end(body)
    },
  }
}
