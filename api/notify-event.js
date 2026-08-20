// Called directly by the app right after an action that should notify other
// members (new chat message, new poll, a penalty applied). Requires the
// caller to be a signed-in Firebase user -- their ID token is verified
// server-side, so this can't be spammed by an arbitrary outside request.
import { adminDb, adminMessaging, adminAuth } from './_firebaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!idToken) return res.status(401).json({ error: 'Missing auth token' });

  let callerUid;
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    callerUid = decoded.uid;
  } catch {
    return res.status(401).json({ error: 'Invalid auth token' });
  }

  const { tontineId, title, body } = req.body || {};
  if (!tontineId || !title || !body) {
    return res.status(400).json({ error: 'Missing tontineId, title or body' });
  }

  try {
    // Confirm the caller is actually a member of this tontine before letting
    // them trigger a notification to its members.
    const tontineSnap = await adminDb.collection('ts_tontines').doc(tontineId).get();
    if (!tontineSnap.exists) return res.status(404).json({ error: 'Tontine not found' });
    const tontineData = tontineSnap.data();
    const memberUserIds = tontineData.memberUserIds || [];
    if (!memberUserIds.includes(callerUid)) {
      return res.status(403).json({ error: 'Not a member of this tontine' });
    }

    // Notify everyone except the person who triggered the event.
    const targetUids = memberUserIds.filter(uid => uid !== callerUid);
    if (targetUids.length === 0) return res.status(200).json({ sent: 0 });

    const tokens = [];
    await Promise.all(targetUids.map(async (uid) => {
      const userSnap = await adminDb.collection('ts_users').doc(uid).get();
      const token = userSnap.data()?.fcmToken;
      if (token) tokens.push(token);
    }));

    if (tokens.length === 0) return res.status(200).json({ sent: 0 });

    const response = await adminMessaging.sendEachForMulticast({
      tokens,
      notification: { title, body },
      webpush: { fcmOptions: { link: '/' } },
    });

    return res.status(200).json({ sent: response.successCount, failed: response.failureCount });
  } catch (err) {
    console.error('notify-event error:', err);
    return res.status(500).json({ error: 'Internal error' });
  }
}
