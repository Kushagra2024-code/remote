const API = import.meta.env.VITE_API_URL ?? '/api';

export async function getSession(sessionId: string, token: string) {
  const res = await fetch(`${API}/session/${sessionId}`, { headers: { 'X-Operator-Token': token } });
  if (!res.ok) throw new Error(`session lookup failed: ${res.status}`);
  return res.json();
}

export async function endSession(sessionId: string, token: string) {
  await fetch(`${API}/session/${sessionId}`, {
    method: 'DELETE', headers: { 'X-Operator-Token': token },
  });
}

export async function health() {
  const res = await fetch('/health');
  return res.json();
}
