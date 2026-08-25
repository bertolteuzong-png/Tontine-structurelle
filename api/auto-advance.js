// Pinged every 5 minutes by cron-job.org (a SEPARATE scheduled task from
// check-reminders.js, which stays hourly -- reminders can be late by up to
// an hour with no real consequence, but a penalty firing "pile a l'heure"
// needs much finer granularity).
//
// Handles the two actions Chantier 5 automates:
//   1) Applying the late-payment penalty automatically, right at the
//      configured deadline hour, for tontines that have "Penalite
//      automatique" enabled (autoPenalty, default ON -- the only one of
//      the two that stays optional, since an admin may want to decide
//      penalties by hand instead).
//   2) Advancing the cycle (and rolling over into a new round once
//      everyone has had their turn) at midnight the night the deadline day
//      ends -- unconditionally, for every tontine. There is no manual
//      button and no opt-out for this one: it always runs. It also
//      immediately repairs any tontine whose currentCycle had drifted past
//      totalCycles from before this system existed, instead of waiting for
//      the next midnight (see isStaleOverrun below).
//
// Deliberately checks "has this already happened for this exact
// round+cycle" rather than "are we inside a narrow time window right now".
// If a cron run is ever missed (a brief Vercel/cron-job.org outage), the
// next run a few minutes later still catches up and fires, instead of
// silently never firing at all and leaving the tontine stuck until an
// admin notices and intervenes manually. This is different on purpose from
// check-reminders.js's narrow-window approach: missing a reminder is
// harmless, missing a penalty/cycle-advance is not.
//
// IMPORTANT: cycleDate()/cycleDeadline() below must stay in sync with the
// identical logic duplicated in api/check-reminders.js and in
// src/utils/helpers.js (getNextDate) -- all three compute a deadline from
// the same fields (roundStartDate, frequency, deadline hour) and must never
// drift apart, or the calendar shown in the app and the automation that
// actually fires would disagree with each other.
//
// Known simplification (same one already made in check-reminders.js):
// times are treated as Cameroon local time (WAT, UTC+1) directly.
//
// Known limitation: chat messages, history entries and push notifications
// generated here are always in French, regardless of each member's chosen
// app language -- there is no signed-in "actor" in a cron job to read a
// language preference from, so this mirrors the same simplification
// check-reminders.js already makes for its reminder notifications.
import { adminDb, adminMessaging } from './_firebaseAdmin.js';
import { FieldValue } from 'firebase-admin/firestore';

const WAT_OFFSET_HOURS = 1;
const FREQ_DAYS = { weekly: 7, biweekly: 14, monthly: 30, bimonthly: 60 };

// UTC-midnight instant of the current cycle's nominal calendar day, before
// the deadline hour is applied. Anchored on roundStartDate (falls back to
// startDate for safety) so a new round is computed from when THAT round
// began, never from the tontine's original creation date.
function cycleDate(tontine) {
  const days = FREQ_DAYS[tontine.frequency] || 7;
  const start = new Date(tontine.roundStartDate || tontine.startDate);
  return new Date(start.getTime() + (tontine.currentCycle - 1) * days * 24 * 60 * 60 * 1000);
}

function cycleDeadline(tontine) {
  const d = cycleDate(tontine);
  const [hh, mm] = (tontine.deadline || '18:00').split(':').map(Number);
  return new Date(Date.UTC(
    d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(),
    hh - WAT_OFFSET_HOURS, mm
  ));
}

// Midnight Cameroon time at the END of the deadline day -- i.e. the moment
// the day rolls over into the next one. Deliberately later the same day
// than the penalty above, per Bertol's explicit instruction: penalty at
// the exact deadline hour, cycle advance only at 00:00 that night.
function cycleRollover(tontine) {
  const d = cycleDate(tontine);
  return new Date(Date.UTC(
    d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1,
    -WAT_OFFSET_HOURS, 0
  ));
}

async function fcmTokensFor(members) {
  const tokens = [];
  await Promise.all(members.map(async (m) => {
    if (!m.uid) return;
    const userSnap = await adminDb.collection('ts_users').doc(m.uid).get();
    const token = userSnap.data()?.fcmToken;
    if (token) tokens.push(token);
  }));
  return tokens;
}

export default async function handler(req, res) {
  const secret = req.headers['x-cron-secret'];
  if (!secret || secret !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const tontinesSnap = await adminDb.collection('ts_tontines').get();
    const now = new Date();
    let penaltiesApplied = 0;
    let cyclesAdvanced = 0;

    for (const tDoc of tontinesSnap.docs) {
      const tontine = tDoc.data();
      if (!tontine.startDate || !tontine.frequency || !tontine.currentCycle) continue;

      const automation = tontine.automationState || {};
      const round = tontine.currentRound || 1;
      const cycle = tontine.currentCycle;

      // ---- 1) Pénalité automatique ------------------------------------
      const autoPenaltyOn = tontine.autoPenalty !== false; // par défaut ON, comme l'interrupteur des Réglages
      const penaltyAlreadyDone = automation.penaltyAppliedRound === round && automation.penaltyAppliedCycle === cycle;

      if (autoPenaltyOn && !penaltyAlreadyDone && now.getTime() >= cycleDeadline(tontine).getTime()) {
        penaltiesApplied += await applyPenalty(tDoc.id, tontine, round, cycle, now);
        await tDoc.ref.update({
          'automationState.penaltyAppliedRound': round,
          'automationState.penaltyAppliedCycle': cycle,
        });
      }

      // ---- 2) Avancement automatique du cycle -------------------------
      // Toujours actif, pour toutes les tontines -- il n'y a plus
      // d'interrupteur ni de bouton manuel côté client (Chantier 5, suite).
      const advanceAlreadyDone = automation.cycleAdvancedRound === round && automation.cycleAdvancedCycle === cycle;
      const totalCycles = tontine.totalCycles || 0;

      // Etat impossible hérité (ex: 6/5) : currentCycle ne peut normalement
      // JAMAIS dépasser totalCycles une fois ce système en place -- le tour
      // aurait dû se terminer exactement au moment où il l'a atteint. Si on
      // observe quand même ce cas (donnée restée bloquée depuis avant ce
      // correctif), on répare tout de suite, sans attendre minuit : il n'y
      // a aucune raison légitime d'attendre une heure précise pour corriger
      // un état qui n'aurait jamais dû exister.
      const isStaleOverrun = totalCycles > 0 && cycle > totalCycles;
      const isNormalRollover = !isStaleOverrun && now.getTime() >= cycleRollover(tontine).getTime();

      if (!advanceAlreadyDone && (isStaleOverrun || isNormalRollover)) {
        await advanceCycleServerSide(tDoc.id, tontine, round, cycle, now);
        await tDoc.ref.update({
          'automationState.cycleAdvancedRound': round,
          'automationState.cycleAdvancedCycle': cycle,
        });
        cyclesAdvanced += 1;
      }
    }

    return res.status(200).json({ ok: true, penaltiesApplied, cyclesAdvanced });
  } catch (err) {
    console.error('auto-advance error:', err);
    return res.status(500).json({ error: 'Internal error' });
  }
}

// Marque chaque membre non payé et pas encore pénalisé comme pénalisé,
// enregistre la pénalité dans l'historique, poste un message système dans
// le chat et envoie une notification push. Reprend la même logique que la
// branche "NC" de toggleParticipation() dans TontineContext.jsx (l'action
// manuelle "Marquer NC"), sans le paid:false qui est déjà le cas.
async function applyPenalty(tontineId, tontine, round, cycle, now) {
  const membersSnap = await adminDb.collection('ts_tontines').doc(tontineId).collection('members').get();
  const unpaid = membersSnap.docs.filter(m => !m.data().paid && !m.data().penalized);
  if (unpaid.length === 0) return 0;

  const dateStr = now.toLocaleDateString('fr-FR');
  const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  for (const m of unpaid) {
    const mData = m.data();
    await m.ref.update({ penalized: true });
    await adminDb.collection('ts_tontines').doc(tontineId).collection('history').add({
      type: 'penalty',
      member: mData.name,
      amount: tontine.penaltyAmount || 0,
      date: dateStr,
      time: timeStr,
      period: `Tour ${round} · Cycle ${cycle}`,
      round,
      createdAt: FieldValue.serverTimestamp(),
    });
    await adminDb.collection('ts_tontines').doc(tontineId).collection('chat').add({
      author: 'Système', authorId: 'system', av: '⚠️', color: '#E63946',
      text: `⚠️ ${mData.name} n'a pas cotisé à temps : pénalité de ${(tontine.penaltyAmount || 0).toLocaleString()} FCFA appliquée automatiquement.`,
      type: 'system', pinned: false, createdAt: FieldValue.serverTimestamp(),
      time: timeStr,
    });
  }

  const tokens = await fcmTokensFor(membersSnap.docs.map(d => d.data()));
  if (tokens.length > 0) {
    await adminMessaging.sendEachForMulticast({
      tokens,
      notification: {
        title: `⚠️ Pénalité appliquée — ${tontine.name}`,
        body: `${unpaid.length} membre(s) n'ayant pas cotisé à temps ont reçu une pénalité automatique.`,
      },
      webpush: { fcmOptions: { link: '/' } },
    });
  }

  return unpaid.length;
}

// Seule implémentation de l'avancement de cycle désormais (il n'y a plus de
// bouton manuel ni de fonction cliente équivalente). Les règles de rotation
// et de compactage des positions doivent rester cohérentes avec celles de
// joinTontine() et removeMember() dans TontineContext.jsx : tout changement
// des règles de position là-bas doit être répercuté ici aussi.
async function advanceCycleServerSide(tontineId, tontine, round, cycle, now) {
  const membersSnap = await adminDb.collection('ts_tontines').doc(tontineId).collection('members').get();
  const members = membersSnap.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() }));
  const outgoing = members.find(m => m.pos === cycle);
  const totalCycles = tontine.totalCycles || members.length;
  const isRoundComplete = cycle >= totalCycles;
  const sortedMembers = [...members].sort((a, b) => a.pos - b.pos);

  const batch = adminDb.batch();
  members.forEach(m => {
    const memberUpdate = { paid: false, penalized: false };
    if (isRoundComplete) {
      const newPos = sortedMembers.findIndex(sm => sm.id === m.id) + 1;
      if (newPos !== m.pos) memberUpdate.pos = newPos;
    }
    batch.update(m.ref, memberUpdate);
  });

  const tontineRef = adminDb.collection('ts_tontines').doc(tontineId);
  const tontineUpdate = isRoundComplete
    ? {
        currentCycle: 1,
        currentRound: round + 1,
        totalCycles: sortedMembers.length,
        roundStartDate: now.toISOString().slice(0, 10),
      }
    : { currentCycle: cycle + 1 };
  batch.update(tontineRef, tontineUpdate);
  await batch.commit();

  const dateStr = now.toLocaleDateString('fr-FR');
  const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  if (outgoing) {
    await adminDb.collection('ts_tontines').doc(tontineId).collection('history').add({
      type: 'benefit',
      member: outgoing.name,
      amount: (tontine.amount || 0) * members.length,
      date: dateStr,
      time: timeStr,
      period: `Tour ${round} · Cycle ${cycle}`,
      round,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  await adminDb.collection('ts_tontines').doc(tontineId).collection('chat').add({
    author: 'Système', authorId: 'system', av: '🔄', color: '#3A86FF',
    text: isRoundComplete
      ? `🎉 Tour ${round} terminé ! Tour ${round + 1} commence, la rotation reprend dans le même ordre.`
      : `🔄 Passage au cycle ${cycle + 1}. Les statuts de cotisation ont été réinitialisés pour tout le monde.`,
    type: 'system', pinned: false, createdAt: FieldValue.serverTimestamp(),
    time: timeStr,
  });

  const tokens = await fcmTokensFor(members);
  if (tokens.length > 0) {
    await adminMessaging.sendEachForMulticast({
      tokens,
      notification: {
        title: tontine.name,
        body: isRoundComplete
          ? `🎉 Tour ${round} terminé ! Le tour ${round + 1} commence.`
          : `🔄 Passage automatique au cycle ${cycle + 1}.`,
      },
      webpush: { fcmOptions: { link: '/' } },
    });
  }
}
