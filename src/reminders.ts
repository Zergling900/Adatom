import type { Candidate } from "./model";

export function flagged(d: Candidate) {
  return (
    d.state === "new" &&
    d.reminder !== "dismissed" &&
    (d.reminder === "keep" || d.valueReview?.priority === true)
  );
}
export function due(d: Candidate, now = Date.now()) {
  return flagged(d) && (!d.remindAfter || d.remindAfter <= now);
}
export function tomorrow(now = Date.now()) {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(9, 0, 0, 0);
  return next.getTime();
}
