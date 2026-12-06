const STORAGE_KEYS = {
  PIN: 'spk_editor_pin',
  TOKEN: 'spk_editor_token',
  SESSION_ROLE: 'spk_session_role',
};

const DEFAULT_PIN = '123456';
const DEFAULT_TOKEN = 'spk_editor_sec_8923';

let pin = localStorage.getItem(STORAGE_KEYS.PIN) || DEFAULT_PIN;
let token = localStorage.getItem(STORAGE_KEYS.TOKEN) || DEFAULT_TOKEN;
let role = 'viewer';

export function initAccess() {
  const params = new URLSearchParams(window.location.search);
  const modeParam = params.get('mode') || params.get('role');
  const tokenParam = params.get('token') || params.get('key');

  if (modeParam === 'editor' && (tokenParam === token || tokenParam === pin)) {
    role = 'editor';
    sessionStorage.setItem(STORAGE_KEYS.SESSION_ROLE, 'editor');
  } else {
    const savedSession = sessionStorage.getItem(STORAGE_KEYS.SESSION_ROLE);
    role = savedSession === 'editor' ? 'editor' : 'viewer';
  }
}

export function getRole() {
  return role;
}

export function isEditorMode() {
  return role === 'editor';
}

export function switchRoleWithPin(inputPin) {
  if (String(inputPin).trim() === pin) {
    role = 'editor';
    sessionStorage.setItem(STORAGE_KEYS.SESSION_ROLE, 'editor');
    return true;
  }
  return false;
}

export function switchToViewer() {
  role = 'viewer';
  sessionStorage.setItem(STORAGE_KEYS.SESSION_ROLE, 'viewer');
  const url = new URL(window.location.href);
  url.searchParams.delete('mode');
  url.searchParams.delete('role');
  url.searchParams.delete('token');
  url.searchParams.delete('key');
  window.history.replaceState({}, '', url.toString());
}

export function changePin(oldPin, newPin) {
  if (String(oldPin).trim() !== pin) {
    return { success: false, message: 'PIN lama tidak sesuai!' };
  }
  if (!newPin || String(newPin).trim().length < 4) {
    return { success: false, message: 'PIN baru minimal harus 4 karakter.' };
  }
  const cleanPin = String(newPin).trim();
  pin = cleanPin;
  localStorage.setItem(STORAGE_KEYS.PIN, cleanPin);

  const newToken = `token_${cleanPin}_${Date.now().toString(36)}`;
  token = newToken;
  localStorage.setItem(STORAGE_KEYS.TOKEN, newToken);

  return { success: true, message: 'PIN Editor berhasil diperbarui!' };
}

export function getViewerShareUrl() {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('role', 'viewer');
  return url.toString();
}

export function getEditorShareUrl() {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('mode', 'editor');
  url.searchParams.set('token', token);
  return url.toString();
}
