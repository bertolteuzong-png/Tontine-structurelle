// Pinged on a schedule by an external cron service (cron-job.org), never by
// the app itself. Protected by a shared secret instead of a Firebase user
// token, since there's no signed-in user in a scheduled job.
//
// For each tontine, this works out the deadline date/time of the CURRENT
// cycle (start date + frequency + cycle number, combined with the tontine's
// configured deadline hour), and sends a reminder to members who haven't
// paid yet once that deadline enters the 24h / day-of / 1h window -- but
// only once per cycle per window, tracked via `remindersSent` on the
// tontine document so an hourly cron doesn't spam the same reminder.
//
// Known simplification: times are treated as Cameroon local time (WAT,
// UTC+1) directly, since the app targets a single-timezone audience. A
// multi-timezone user base would need per-tontine timezone storage instead.
import { adminDb, adminMessaging } from './_firebaseAdmin.js';

const WAT_OFFSET_HOURS = 1;
const FREQ_DAYS = { weekly: 7, biweekly: 14, monthly: 30, bimonthly: 60 };

function cycleDeadline(tontine) {
  const days = FREQ_DAYS[tontine.frequency] || 7;
  // Anchored on roundStartDate (added in Chantier 5) rather than the
  // tontine's original startDate, so reminders keep working correctly once
  // a round completes and a new one starts -- otherwise every deadline in
  // round 2+ would silently compute against the tontine's creation date and
  // look months overdue. Falls back to startDate for older tontines that
  // somehow lack the field.
  const start = new Date(tontine.roundStartDate || tontine.startDate);
  const cycleDate = new Date(start.getTime() + (tontine.currentCycle - 1) * days * 24 * 60 * 60 * 1000);
  const [hh, mm] = (tontine.deadline || '18:00').split(':').map(Number);
  // Build the deadline as a UTC instant equivalent to hh:mm Cameroon time.
  return new Date(Date.UTC(
    cycleDate.getUTCFullYear(), cycleDate.getUTCMonth(), cycleDate.getUTCDate(),
    hh - WAT_OFFSET_HOURS, mm
  ));
}

function windowHit(hoursUntil, target, toleranceHours) {
  return Math.abs(hoursUntil - target) <= toleranceHours;
}

export default async function handler(req, res) {
  const secret = req.headers['x-cron-secret'];
  if (!secret || secret !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const tontinesSnap = await adminDb.collection('ts_tontines').get();
    const now = new Date();
    let totalSent = 0;

    for (const tDoc of tontinesSnap.docs) {
      const tontine = tDoc.data();
      if (!tontine.startDate || !tontine.frequency) continue;

      const deadline = cycleDeadline(tontine);
      const hoursUntil = (deadline.getTime() - now.getTime()) / (1000 * 60 * 60);

      const sentFor = tontine.remindersSent?.cycle === tontine.currentCycle
        ? tontine.remindersSent
        : { cycle: tontine.currentCycle };

      const windows = [
        { key: 'r24h', enabled: tontine.reminder24h !== false, target: 24, tolerance: 1.5, label: '24h avant' },
        { key: 'rDay', enabled: tontine.reminderDay !== false, target: 12, tolerance: 12, label: "aujourd'hui" },
        { key: 'r1h', enabled: tontine.reminder1h !== false, target: 1, tolerance: 0.75, label: '1h avant' },
      ];

      for (const w of windows) {
        if (!w.enabled || sentFor[w.key]) continue;
        if (!windowHit(hoursUntil, w.target, w.tolerance)) continue;

        const membersSnap = await adminDb.collection('ts_tontines').doc(tDoc.id).collection('members').get();
        const unpaidUids = membersSnap.docs
          .filter(m => !m.data().paid && m.data().uid)
          .map(m => m.data().uid);

        if (unpaidUids.length > 0) {
          const tokens = [];
          await Promise.all(unpaidUids.map(async (uid) => {
            const userSnap = await adminDb.collection('ts_users').doc(uid).get();
            const token = userSnap.data()?.fcmToken;
            if (token) tokens.push(token);
          }));

          if (tokens.length > 0) {
            const response = await adminMessaging.sendEachForMulticast({
              tokens,
              notification: {
                title: `⏰ Rappel de cotisation — ${tontine.name}`,
                body: `N'oubliez pas de cotiser (${w.label}) pour ${tontine.name}.`,
              },
              webpush: { fcmOptions: { link: '/' } },
            });
            totalSent += response.successCount;
          }
        }

        sentFor[w.key] = true;
      }

      await tDoc.ref.update({ remindersSent: sentFor });
    }

    return res.status(200).json({ ok: true, totalSent });
  } catch (err) {
    console.error('check-reminders error:', err);
    return res.status(500).json({ error: 'Internal error' });
  }
}
