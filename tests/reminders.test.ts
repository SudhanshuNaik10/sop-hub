import { afterAll, describe, expect, it } from "vitest";
import { closePool } from "@/lib/db";
import type { Mail } from "@/lib/mailer";
import { inWorkingHours, sendDueReminders } from "@/lib/services/reminders";
import * as sops from "@/lib/services/sops";
import { company, person } from "./helpers";

afterAll(closePool);

// The next weekday at 12:00 UTC after `days` days: inside both shifts, summer or winter.
function later(days: number) {
  const date = new Date(Date.now() + days * 86_400_000);
  date.setUTCHours(12, 0, 0, 0);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

describe("shift hours", () => {
  it("follows each shift's own clock, including UK summer time", () => {
    const winter = new Date("2026-01-14T08:30:00Z"); // 14:00 IST, 08:30 London
    const summer = new Date("2026-07-15T08:30:00Z"); // 14:00 IST, 09:30 London
    expect(inWorkingHours("india", winter)).toBe(true);
    expect(inWorkingHours("uk", winter)).toBe(false);
    expect(inWorkingHours("uk", summer)).toBe(true);
    expect(inWorkingHours("india", new Date("2026-07-18T08:30:00Z"))).toBe(false); // Saturday
  });
});

describe("reminders", () => {
  it("sends exactly one per version, even with two workers", async () => {
    const c = await company();
    const admin = await person([[c, "admin"]]);
    const slow = await person([[c, "employee"]], "uk");
    const quick = await person([[c, "employee"]]);
    const { id } = await sops.createSop(admin, c, { title: "Remind", body: "x" });
    await sops.publishSop(admin, c, id, { versionNo: 1, requiresAck: true });
    await sops.acknowledge(quick, c, id, 1);

    const inbox: Mail[] = [];
    const mailer = { async send(mail: Mail) { inbox.push(mail); } };
    const mine = () => inbox.filter((m) => [slow.email, quick.email].includes(m.to));

    await sendDueReminders(mailer, later(3));
    expect(mine()).toHaveLength(0);

    await Promise.all([sendDueReminders(mailer, later(8)), sendDueReminders(mailer, later(8))]);
    await sendDueReminders(mailer, later(20));
    expect(mine().map((m) => m.to)).toEqual([slow.email]);

    // A new version that needs acknowledgement earns its own single reminder.
    await sops.editSop(admin, c, id, 1, { title: "Remind", body: "changed" });
    await sops.publishSop(admin, c, id, { versionNo: 2, requiresAck: true });
    await sendDueReminders(mailer, later(8));
    await sendDueReminders(mailer, later(9));
    expect(mine().filter((m) => m.to === slow.email)).toHaveLength(2);
  });

  it("retries when the mail server rejects the message", async () => {
    const c = await company();
    const admin = await person([[c, "admin"]]);
    const employee = await person([[c, "employee"]]);
    const { id } = await sops.createSop(admin, c, { title: "Retry", body: "x" });
    await sops.publishSop(admin, c, id, { versionNo: 1, requiresAck: true });

    await sendDueReminders({ async send() { throw new Error("smtp down"); } }, later(8));
    const inbox: string[] = [];
    await sendDueReminders({ async send(m) { inbox.push(m.to); } }, later(8));
    expect(inbox).toContain(employee.email);
  });
});
