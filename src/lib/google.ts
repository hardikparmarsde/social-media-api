import { OAuth2Client } from "google-auth-library";

export interface GoogleProfile {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
}

/** Checks a Google ID token from the sign-in button. Tests pass a fake instead. */
export type GoogleVerifier = (credential: string) => Promise<GoogleProfile>;

export function googleVerifier(clientId: string | undefined): GoogleVerifier | null {
  if (!clientId) return null;
  const client = new OAuth2Client(clientId);
  return async (credential) => {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email) throw new Error("Google token has no account id or email");
    return {
      googleId: p.sub,
      email: p.email,
      emailVerified: p.email_verified === true,
      name: p.name ?? p.email.split("@")[0]!,
      picture: p.picture ?? null,
    };
  };
}
