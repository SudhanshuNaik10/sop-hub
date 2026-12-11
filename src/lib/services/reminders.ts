import { query } from "../db";
import type { Mailer } from "../mailer";

export const REMIND_AFTER_HOURS = 7 * 24;

// Working window of each shift, in the shift's own time zone (so UK summer time is handled).
const SHIFTS = {
  india: { zone: "Asia/Kolkata", from: 9, to: 19 },
  uk: { zone: "Europe/London", from: 9, to: 18 },
} as const;
export type Shift = keyof typeof SHIFTS;

export function inWorkingHours(shift: Shift, now: Date): boolean {
  const { zone, from, to } = SHIFTS[shift];
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23", weekday: "short" })
    .formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")!.value);
  const day = parts.find((p) => p.type === "weekday")!.value;
  return day !== "Sat" && day !== "Sun" && hour >= from && hour < to;
}

/**
 * "7 days" is exactly 168 hours from the later of: the publish that required
 * acknowledgement, or the day the person joined. The same length of time for everyone;
 * only the moment of delivery depends on the shift.
 */
export async function sendDueReminders(mailer: Mailer, now = new Date(), batch = 500) {
  const shifts = (Object.keys(SHIFTS) as Shift[]).filter((s) => inWorkingHours(s, now));
  if (shifts.length === 0) return 0;
  const due = await query<{
    user_id: string; email: string; name: string; sop_id: string; required_version_no: number; title: string; company: string;
  }>(
    `SELECT u.id AS user_id, u.email, u.name, s.id AS sop_id, s.required_version_no, v.title, c.name AS company
       FROM sops s
       JOIN companies c ON c.id = s.company_id
       JOIN sop_versions v ON v.sop_id = s.id AND v.version_no = s.published_version_no
       JOIN memberships m ON m.company_id = s.company_id AND m.role = 'employee' AND m.left_at IS NULL
       JOIN users u ON u.id = m.user_id AND u.shift = ANY($1)
      WHERE s.deleted_at IS NULL AND s.archived_at IS NULL
        AND GREATEST(s.required_since, m.joined_at) <= $2::timestamptz - make_interval(hours => $3)
        AND NOT EXISTS (SELECT 1 FROM acknowledgements a
                         WHERE a.user_id = u.id AND a.sop_id = s.id AND a.version_no >= s.required_version_no)
        AND NOT EXISTS (SELECT 1 FROM reminders r
                         WHERE r.user_id = u.id AND r.sop_id = s.id AND r.required_version_no = s.required_version_no)
      LIMIT $4`, [shifts, now, REMIND_AFTER_HOURS, batch]);

  let sent = 0;
  for (const item of due) {
    const key = [item.user_id, item.sop_id, item.required_version_no];
    // Claim before sending: of two workers, only one gets a row back.
    const claimed = await query(
      "INSERT INTO reminders (user_id, sop_id, required_version_no) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1", key);
    if (claimed.length === 0) continue;
    try {
      await mailer.send({
        to: item.email,
        subject: `Please acknowledge: ${item.title}`,
        text: `Hi ${item.name},\n\n"${item.title}" (${item.company}) is waiting for your acknowledgement.\n` +
          `Open it here: ${process.env.APP_URL ?? "http://localhost:3000"}\n`,
      });
    } catch (error) {
      // The mail server refused it, so release the claim and try again next run.
      await query("DELETE FROM reminders WHERE user_id=$1 AND sop_id=$2 AND required_version_no=$3", key);
      console.error("Reminder failed", error);
      continue;
    }
    await query("UPDATE reminders SET sent_at = now() WHERE user_id=$1 AND sop_id=$2 AND required_version_no=$3", key);
    sent++;
  }
  return sent;
}
