import { useTheme } from '../context/ThemeContext';

export default function LanguagePicker() {
  const { setLang } = useTheme();
  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(160deg,#E63946 0%,#FF9F1C 45%,#2DC653 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
    }}>
      <div style={{ width: '100%', maxWidth: 380, textAlign: 'center' }}>
        <div style={{ fontSize: 56, marginBottom: 16 }}>🌍</div>
        <h1 style={{ color: '#fff', fontSize: 22, fontWeight: 900, margin: '0 0 8px' }}>Choisissez votre langue</h1>
        <p style={{ color: 'rgba(255,255,255,0.85)', margin: '0 0 28px', fontSize: 15 }}>Please choose your language</p>
        <button onClick={() => setLang('fr')} style={{ width: '100%', padding: 18, borderRadius: 16, border: 'none', background: '#fff', marginBottom: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', boxShadow: '0 8px 24px rgba(0,0,0,0.15)' }}>
          <span style={{ fontSize: 30 }}>🇫🇷</span>
          <span><p style={{ margin: 0, fontWeight: 800, fontSize: 16, color: '#1A1A2E' }}>Français</p><p style={{ margin: 0, fontSize: 12, color: '#888' }}>Continuer en français</p></span>
        </button>
        <button onClick={() => setLang('en')} style={{ width: '100%', padding: 18, borderRadius: 16, border: 'none', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', boxShadow: '0 8px 24px rgba(0,0,0,0.15)' }}>
          <span style={{ fontSize: 30 }}>🇬🇧</span>
          <span><p style={{ margin: 0, fontWeight: 800, fontSize: 16, color: '#1A1A2E' }}>English</p><p style={{ margin: 0, fontSize: 12, color: '#888' }}>Continue in English</p></span>
        </button>
        <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 20 }}>Vous pourrez changer à tout moment dans Paramètres · You can change this anytime in Settings</p>
      </div>
    </div>
  );
}
