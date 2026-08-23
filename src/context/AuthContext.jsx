import { createContext, useContext, useEffect, useState, useRef } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  deleteUser,
  onAuthStateChanged,
  updateProfile,
  reauthenticateWithCredential,
  EmailAuthProvider,
} from 'firebase/auth';
import { doc, setDoc, getDoc, deleteDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { useTheme } from './ThemeContext';

const AuthContext = createContext();

// Friendly error messages for common Firebase Auth error codes.
// Centralized here so LoginScreen and any other caller share the exact
// same wording instead of maintaining their own duplicate copy.
export const getAuthErrorMessage = (code, t) => {
  const AUTH_ERROR_MESSAGES = {
    'auth/user-not-found': t.authErrUserNotFound,
    'auth/wrong-password': t.authErrWrongPassword,
    'auth/invalid-credential': t.authErrInvalidCredential,
    'auth/email-already-in-use': t.authErrEmailInUse,
    'auth/weak-password': t.authErrWeakPassword,
    'auth/invalid-email': t.authErrInvalidEmail,
    'auth/network-request-failed': t.authErrNetwork,
    'auth/too-many-requests': t.authErrTooManyRequests,
    'auth/requires-recent-login': t.authErrRequiresRecentLogin,
  };
  return AUTH_ERROR_MESSAGES[code] || t.authErrGeneric;
};

export function AuthProvider({ children }) {
  const { t } = useTheme();
  const [user, setUser] = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  // Optional hook set by TontineProvider so deleteAccount can clean up memberships first
  const cleanupBeforeDeleteRef = useRef(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        setUser(firebaseUser);
        try {
          const snap = await getDoc(doc(db, 'ts_users', firebaseUser.uid));
          if (snap.exists()) setUserProfile(snap.data());
        } catch (e) {
          console.log('Profile load error:', e);
        }
      } else {
        setUser(null);
        setUserProfile(null);
      }
      setLoading(false);
    });
    return unsub;
  }, []);

  const register = async (email, password, name, role) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name });
    const profile = {
      uid: cred.user.uid,
      name,
      email,
      role,
      avatar: null,
      createdAt: serverTimestamp(),
      tontineIds: [],
      fcmToken: null,
      hasDonated: false,
    };
    await setDoc(doc(db, 'ts_users', cred.user.uid), profile);
    setUserProfile(profile);
    return cred;
  };

  const login = (email, password) => signInWithEmailAndPassword(auth, email, password);
  const logout = () => signOut(auth);
  const resetPassword = (email) => sendPasswordResetEmail(auth, email);

  // Called by TontineProvider to register its cleanup function
  const registerDeleteCleanup = (fn) => { cleanupBeforeDeleteRef.current = fn; };

  // Firebase requires a "recent" login before allowing deleteUser() -- if
  // the session is more than a few minutes old it throws
  // auth/requires-recent-login instead of deleting anything. The previous
  // version had no error handling, so that failure was silently swallowed:
  // the Firestore profile got deleted but the Auth account never did,
  // leaving an orphaned record that couldn't be removed later. This
  // detects that case and lets the UI ask for the password to
  // reauthenticate, then retries.
  const deleteAccount = async (password) => {
    if (!user) return { success: false, error: t.notLoggedIn };
    try {
      if (password) {
        const credential = EmailAuthProvider.credential(user.email, password);
        await reauthenticateWithCredential(user, credential);
      }
      if (cleanupBeforeDeleteRef.current) {
        await cleanupBeforeDeleteRef.current();
      }
      await deleteDoc(doc(db, 'ts_users', user.uid));
      await deleteUser(user);
      return { success: true };
    } catch (err) {
      if (err.code === 'auth/requires-recent-login') {
        return { success: false, needsReauth: true };
      }
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        return { success: false, error: t.authErrWrongPassword };
      }
      console.error('deleteAccount failed:', err);
      return { success: false, error: err.message || t.deleteFailed };
    }
  };

  const updateUserProfile = async (data) => {
    if (!user) return;
    const updated = { ...userProfile, ...data };
    await setDoc(doc(db, 'ts_users', user.uid), updated, { merge: true });
    setUserProfile(updated);

    // The member record inside each tontine is a copy taken at join time
    // (avatar, initials, name) -- it never updates itself afterward. If the
    // person just changed their photo or display name, push that change
    // into every tontine they belong to so it shows up in Membres,
    // Participation and Stats everywhere, not just on their own Profil tab.
    if ((data.avatar !== undefined || data.name !== undefined) && updated.tontineIds?.length) {
      const memberUpdate = {};
      if (data.avatar !== undefined) memberUpdate.avatar = data.avatar;
      if (data.name !== undefined) {
        memberUpdate.name = data.name;
        memberUpdate.av = data.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
      }
      await Promise.allSettled(
        updated.tontineIds.map(tid =>
          updateDoc(doc(db, 'ts_tontines', tid, 'members', user.uid), memberUpdate)
        )
      );
    }
  };

  return (
    <AuthContext.Provider value={{
      user, userProfile, loading,
      register, login, logout, resetPassword, deleteAccount, updateUserProfile,
      registerDeleteCleanup,
    }}>
      {!loading && children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
