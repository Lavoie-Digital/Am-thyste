import { notFound, redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/dal";
import { getAdminDb } from "@/lib/firebase/admin";
import { usersCol } from "@/lib/firebase/collections";
import type { AppUser } from "@/lib/types";

/**
 * Stable, admin-only link to an applicant's diploma, used by the owner's
 * "Nouvelle demande pro" email. The email used to link the raw Firebase Storage
 * download URL, but SendGrid click tracking rewrites links and decodes the
 * `%2F` in that URL, so the owner got a broken page when she tapped
 * "Voir le diplôme". This URL has nothing encoded in it, and it checks that the
 * viewer is an admin before redirecting to the file.
 */
export default async function DiplomaRedirect({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = await params;
  await requireRole("admin", `/pro/connexion?redirect=/admin/pros/${encodeURIComponent(uid)}/diplome`);

  const db = getAdminDb();
  if (!db) notFound();
  const snap = await usersCol(db).doc(uid).get();
  const url = snap.exists ? (snap.data() as AppUser).proProfile?.diplomaUrl : undefined;
  if (!url) notFound();
  redirect(url);
}
