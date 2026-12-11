import { mailerFromEnv } from "../src/lib/mailer";
import { sendDueReminders } from "../src/lib/services/reminders";

const every = Number(process.env.REMINDER_INTERVAL_SECONDS ?? 600) * 1000;
const mailer = mailerFromEnv();

async function run() {
  try {
    const sent = await sendDueReminders(mailer);
    if (sent) console.log(`sent ${sent} reminder(s)`);
  } catch (error) {
    console.error("reminder run failed", error);
  }
  setTimeout(run, every);
}

await run();
