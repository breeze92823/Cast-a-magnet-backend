// Calls to the Boxity API (https://docs.bloxity.io/#html5). The environment is the one Boxity
// hosting injects (BLOXITY_*), production when nothing was told. Nothing here throws.

export const GAME_SLUG = process.env.BLOXITY_GAME_SLUG || "cast-a-magnet";
export const apiUrl = () => (process.env.BLOXITY_API_URL || "https://api.bloxity.io").replace(/\/$/, "");

const TIMEOUT_MS = 8000;

export interface VerifiedUser {
  userId: string;
  username: string;
  pfp: string;
}

type Verifier = (token: string) => Promise<VerifiedUser | null>;

// Who a player's token belongs to; null when Boxity refuses it or can't be asked. The returned
// id is the only account id the room trusts.
let verifier: Verifier = async (token) => {
  try {
    const res = await fetch(`${apiUrl()}/v1/auth/game-token/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ gameSlug: GAME_SLUG }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body: any = await res.json();
    const u = body?.user;
    if (!body?.valid || typeof u?._id !== "string" || !u._id) return null;
    return { userId: u._id, username: String(u.displayName || u.username || ""), pfp: typeof u.pfp === "string" ? u.pfp : "" };
  } catch (err) {
    console.warn("[bloxity] token verify failed", (err as Error)?.message);
    return null;
  }
};
export const verifyToken: Verifier = (token) => verifier(token);

// Test-only seam.
export function __setVerifierForTest(fake: Verifier): () => void {
  const real = verifier;
  verifier = fake;
  return () => (verifier = real);
}

// A rewarded-ad token, good once: true only when Boxity says an ad was watched for this game.
export async function verifyReward(rewardToken: string): Promise<boolean> {
  try {
    const res = await fetch(`${apiUrl()}/v1/ads/reward/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameSlug: GAME_SLUG, rewardToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok && ((await res.json()) as any)?.valid === true;
  } catch {
    return false;
  }
}
