import test from "node:test";
import assert from "node:assert/strict";
import {
  expandCalendarOccurrences,
  findOverlaps,
} from "./calendar.mjs";

test("expands selected weekdays only within the configured recurrence dates", () => {
  const reminders = [{
    id: "weekly",
    date: "2026-12-14",
    start_time: "09:00",
    end_time: "09:30",
    recurrence: { frequency: "weekly", weekdays: [0, 2], end_date: "2026-12-22" },
  }];

  const events = expandCalendarOccurrences(reminders, "2026-12-13", "2026-12-23");

  assert.deepEqual(events.map((event) => event.occurrenceDate), [
    "2026-12-14",
    "2026-12-16",
    "2026-12-21",
  ]);
});

test("monthly recurrence clamps short months to their last day", () => {
  const reminders = [{
    id: "monthly",
    date: "2027-01-31",
    start_time: "09:00",
    end_time: "10:00",
    recurrence: { frequency: "monthly", weekdays: [], end_date: "2027-04-30" },
  }];

  const events = expandCalendarOccurrences(reminders, "2027-01-01", "2027-04-30");

  assert.deepEqual(events.map((event) => event.occurrenceDate), [
    "2027-01-31",
    "2027-02-28",
    "2027-03-31",
    "2027-04-30",
  ]);
});

test("detects true overlaps but permits adjacent events", () => {
  const events = [
    { id: "first", occurrenceDate: "2026-12-16", start_time: "09:00", end_time: "09:30" },
    { id: "second", occurrenceDate: "2026-12-16", start_time: "09:30", end_time: "10:00" },
    { id: "third", occurrenceDate: "2026-12-16", start_time: "09:15", end_time: "09:45" },
  ];

  assert.deepEqual(findOverlaps(events).map((pair) => pair.map((event) => event.id)), [
    ["first", "third"],
    ["second", "third"],
  ]);
});
