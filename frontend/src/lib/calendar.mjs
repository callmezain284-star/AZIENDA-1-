export const CALENDAR_CATEGORIES = [
  "Business",
  "Personal",
  "Projects",
  "Meetings",
  "Study",
  "Important deadlines",
];

export function dateFromISO(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

export function isoFromDate(value) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function addCalendarDays(value, days) {
  const result = dateFromISO(value);
  result.setDate(result.getDate() + days);
  return isoFromDate(result);
}

export function expandCalendarOccurrences(reminders, rangeStart, rangeEnd) {
  const rangeStartDate = dateFromISO(rangeStart);
  const rangeEndDate = dateFromISO(rangeEnd);
  const events = [];
  reminders.forEach((reminder) => {
    const firstDate = dateFromISO(reminder.date);
    const recurrence = reminder.recurrence;
    if (!recurrence) {
      if (firstDate >= rangeStartDate && firstDate <= rangeEndDate) {
        events.push({ ...reminder, occurrenceDate: reminder.date, occurrenceKey: `${reminder.id}:${reminder.date}` });
      }
      return;
    }

    const from = new Date(Math.max(firstDate.getTime(), rangeStartDate.getTime()));
    for (let cursor = from; cursor <= rangeEndDate; cursor.setDate(cursor.getDate() + 1)) {
      if (cursor < firstDate || (recurrence.end_date && isoFromDate(cursor) > recurrence.end_date)) continue;
      const weekday = (cursor.getDay() + 6) % 7;
      let matches = false;
      if (recurrence.frequency === "daily") matches = true;
      if (recurrence.frequency === "weekly" || recurrence.frequency === "custom") {
        matches = (recurrence.weekdays || [((firstDate.getDay() + 6) % 7)]).includes(weekday);
      }
      if (recurrence.frequency === "monthly") {
        const scheduledDay = Math.min(
          firstDate.getDate(),
          new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate(),
        );
        matches = cursor.getDate() === scheduledDay;
      }
      if (matches) {
        const occurrenceDate = isoFromDate(cursor);
        events.push({
          ...reminder,
          occurrenceDate,
          occurrenceKey: `${reminder.id}:${occurrenceDate}`,
        });
      }
    }
  });
  return events.sort((left, right) =>
    left.occurrenceDate.localeCompare(right.occurrenceDate)
    || left.start_time.localeCompare(right.start_time),
  );
}

export function intervalsOverlap(left, right) {
  return left.occurrenceDate === right.occurrenceDate
    && left.start_time < right.end_time
    && right.start_time < left.end_time
    && left.id !== right.id;
}

export function findOverlaps(events) {
  const overlaps = [];
  for (let index = 0; index < events.length; index += 1) {
    for (let nextIndex = index + 1; nextIndex < events.length; nextIndex += 1) {
      if (intervalsOverlap(events[index], events[nextIndex])) {
        overlaps.push([events[index], events[nextIndex]]);
      }
    }
  }
  return overlaps;
}
