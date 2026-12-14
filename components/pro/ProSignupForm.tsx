"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { deleteUser, type User as FirebaseUser } from "firebase/auth";
import { useAuth } from "@/lib/auth/AuthContext";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { createProfile, getMyAccess } from "@/lib/actions/auth";
import { getClientStorage, getClientAuth } from "@/lib/firebase/client";
import { Field, inputClass } from "@/components/auth/AuthShell";
import { DiplomaDropzone } from "@/components/pro/DiplomaDropzone";
import { Button } from "@/components/ui/Button";

export function ProSignupForm() {
  const { dict } = useLocale();
  const { user, signUp, signIn, signOut, configured } = useAuth();
  const router = useRouter();
  const isLoggedIn = !!user;
  const [error, setError] = useState("");
  const [existingAccount, setExistingAccount] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // True when the applicant ends up signed in (already was, or signed in to an
  // existing account from this form) — they keep the session and go to /pro/espace.
  const [keptSession, setKeptSession] = useState(false);
  const [diploma, setDiploma] = useState<File | null>(null);
  // Set when the applicant turns out to already be an approved (or pending) pro:
  // we show a notice and send them to their account instead of re-asking for
  // a diploma that is already on file.
  const [alreadyPro, setAlreadyPro] = useState<"approved" | "pending" | null>(null);
  const [form, setForm] = useState({
    displayName: user?.displayName || "",
    email: user?.email || "",
    password: "",
    businessName: "",
    phone: "",
    line1: "",
    city: "",
    province: "Québec",
    postalCode: "",
    country: "Canada",
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setExistingAccount(false);
    if (!configured) {
      setError(dict.auth.errorGeneric);
      return;
    }
    setLoading(true);
    let createdUser: FirebaseUser | null = null;
    let profileCreated = false;
    let signedInExisting = false;
    try {
      if (isLoggedIn) {
        // Already authenticated (e.g. signed in as a customer): reuse the
        // existing session instead of creating a new Firebase account, which
        // would fail with email-already-in-use since that email is taken.
      } else if (!diploma) {
        // No diploma attached. If these are the credentials of an existing
        // account that is already approved or pending, the diploma is already
        // on file, so don't ask for it again (an approved pro was once told to
        // go find hers). Otherwise the diploma really is required.
        try {
          await signIn(form.email, form.password);
          signedInExisting = true;
        } catch {
          setError(dict.pro.diplomaRequired);
          return;
        }
      } else {
        try {
          createdUser = await signUp(form.email, form.password, form.displayName);
        } catch (err) {
          const code = (err as { code?: string })?.code ?? "";
          if (!code.includes("email-already")) throw err;
          // The email already has an account (typically a customer who signed up
          // earlier). Bouncing them with "email already in use" is how a real
          // applicant once walked away believing her request was sent. Sign in
          // with the password typed here and attach the application to it.
          try {
            await signIn(form.email, form.password);
            signedInExisting = true;
          } catch {
            setExistingAccount(true);
            return;
          }
        }
      }

      if (isLoggedIn || signedInExisting) {
        const access = await getMyAccess();
        const status =
          access?.role === "admin" || access?.proStatus === "approved"
            ? "approved"
            : access?.proStatus === "pending" && !diploma
              ? "pending"
              : null;
        if (status) {
          setAlreadyPro(status);
          router.refresh();
          setTimeout(() => router.push("/pro/espace"), 4000);
          return;
        }
      }

      if (!diploma) {
        // Signed-in customer with no application yet: they stay signed in and
        // the form shows that the diploma is needed.
        setError(dict.pro.diplomaRequired);
        return;
      }

      // Upload the diploma now that the account (and Storage auth) exists.
      const storage = getClientStorage();
      const uid = getClientAuth()?.currentUser?.uid;
      if (!storage || !uid) throw new Error("not-configured");
      const ext = diploma.type === "application/pdf" ? "pdf" : (diploma.name.split(".").pop() || "jpg");
      const dest = storageRef(storage, `diplomas/${uid}/${Date.now()}.${ext}`);
      await uploadBytes(dest, diploma, { contentType: diploma.type });
      const diplomaUrl = await getDownloadURL(dest);

      const res = await createProfile({
        displayName: form.displayName,
        applyAsPro: true,
        pro: {
          businessName: form.businessName,
          diplomaUrl,
          phone: form.phone,
          line1: form.line1,
          city: form.city,
          province: form.province,
          postalCode: form.postalCode,
          country: form.country,
        },
      });
      if (!res.ok) throw new Error(res.error);
      if (res.alreadyApproved) {
        setAlreadyPro("approved");
        router.refresh();
        setTimeout(() => router.push("/pro/espace"), 4000);
        return;
      }

      // Profile is saved and emails sent — from here the application is committed,
      // so a hiccup below must NOT roll the account back.
      profileCreated = true;

      if (isLoggedIn || signedInExisting) {
        // Already had an account before this application — keep them signed in
        // and send them to their account, where the pending status now shows.
        router.refresh();
        setKeptSession(true);
        setSubmitted(true);
        setTimeout(() => router.push("/pro/espace"), 4000);
      } else {
        // Newly created account, pending approval — sign the applicant out so
        // they are NOT logged in, thank them, then send them to the shop.
        await signOut();
        router.refresh();
        setSubmitted(true);
        setTimeout(() => router.push("/boutique"), 4000);
      }
    } catch (err: unknown) {
      // If the account was created this attempt but a later step failed (diploma
      // upload, profile write…), roll it back so the email can be reused on retry.
      if (createdUser && !profileCreated) {
        try {
          await deleteUser(createdUser);
        } catch {
          /* deletion may need a recent login; ignore and fall through to sign-out */
        }
        await signOut();
      }
      const code = (err as { code?: string })?.code ?? "";
      setError(code.includes("email-already") ? dict.auth.errorEmailInUse : dict.auth.errorGeneric);
    } finally {
      setLoading(false);
    }
  };

  if (alreadyPro) {
    return (
      <div className="space-y-5 py-6 text-center">
        <span className="text-3xl text-gold">✦</span>
        <h2 className="font-display text-2xl tracking-wide text-ink">
          {alreadyPro === "approved" ? dict.pro.alreadyApprovedTitle : dict.pro.alreadyPendingTitle}
        </h2>
        <p className="mx-auto max-w-md text-sm leading-relaxed text-ink/65">
          {alreadyPro === "approved" ? dict.pro.alreadyApprovedDesc : dict.pro.alreadyPendingDesc}
        </p>
        <Link
          href="/pro/espace"
          className="inline-flex h-12 items-center rounded-full bg-[#211a2c] px-7 text-xs uppercase tracking-[0.16em] text-[#faf7f2] transition-colors hover:bg-[#382c42]"
        >
          {dict.pro.thanksCtaAccount}
        </Link>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="space-y-5 py-6 text-center">
        <span className="text-3xl text-gold">✦</span>
        <h2 className="font-display text-2xl tracking-wide text-ink">{dict.pro.thanksTitle}</h2>
        <p className="mx-auto max-w-md text-sm leading-relaxed text-ink/65">{dict.pro.thanksDesc}</p>
        <Link
          href={keptSession ? "/pro/espace" : "/boutique"}
          className="inline-flex h-12 items-center rounded-full bg-[#211a2c] px-7 text-xs uppercase tracking-[0.16em] text-[#faf7f2] transition-colors hover:bg-[#382c42]"
        >
          {keptSession ? dict.pro.thanksCtaAccount : dict.pro.thanksCta}
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4 text-left">
      {!configured && (
        <p className="rounded-xl border border-gold/30 bg-gold/10 px-4 py-3 text-xs text-gold">
          Firebase n&apos;est pas encore configuré. Ajoutez vos clés dans .env.local.
        </p>
      )}
      {isLoggedIn && (
        <p className="rounded-xl border border-ink/10 bg-ink/5 px-4 py-3 text-xs text-ink/65">
          {dict.pro.loggedInAs.replace("{email}", user?.email || "")}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={dict.common.name}>
          <input required value={form.displayName} onChange={set("displayName")} className={inputClass} />
        </Field>
        <Field label={dict.common.phone}>
          <input required value={form.phone} onChange={set("phone")} className={inputClass} />
        </Field>
      </div>
      {!isLoggedIn && (
        <>
          <Field label={dict.common.email}>
            <input type="email" required value={form.email} onChange={set("email")} className={inputClass} autoComplete="email" />
          </Field>
          <Field label={dict.common.password}>
            <input type="password" required minLength={6} value={form.password} onChange={set("password")} className={inputClass} autoComplete="new-password" />
          </Field>
        </>
      )}

      <div className="border-t border-ink/10 pt-4">
        <Field label={dict.pro.businessName}>
          <input required value={form.businessName} onChange={set("businessName")} className={inputClass} />
        </Field>
        <div className="mt-4">
          <span className="mb-1.5 block text-xs uppercase tracking-[0.15em] text-ink-mute">
            {dict.pro.diploma}
          </span>
          <DiplomaDropzone value={diploma} onChange={setDiploma} />
          {dict.pro.diplomaHint && (
            <span className="mt-1 block text-xs text-ink/45">{dict.pro.diplomaHint}</span>
          )}
        </div>
        <div className="mt-4">
          <Field label="Adresse">
            <input required value={form.line1} onChange={set("line1")} className={inputClass} placeholder="123 rue Principale" />
          </Field>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Ville">
            <input required value={form.city} onChange={set("city")} className={inputClass} />
          </Field>
          <Field label="Province">
            <input required value={form.province} onChange={set("province")} className={inputClass} />
          </Field>
          <Field label="Code postal">
            <input required value={form.postalCode} onChange={set("postalCode")} className={inputClass} />
          </Field>
        </div>
      </div>

      {existingAccount && (
        <div className="rounded-xl border border-gold/30 bg-gold/10 px-4 py-4 text-sm leading-relaxed text-ink/80">
          <p>{dict.pro.existingAccount}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
            <Link
              href="/pro/connexion?redirect=/pro/inscription"
              className="font-medium text-ink underline underline-offset-4"
            >
              {dict.pro.existingAccountLogin}
            </Link>
            <Link href="/pro/mot-de-passe-oublie" className="text-ink/60 underline-offset-4 hover:underline">
              {dict.auth.forgotPassword}
            </Link>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-300">{error}</p>}
      <Button type="submit" disabled={loading} className="w-full" size="lg">
        {loading ? dict.common.loading : dict.pro.submitApplication}
      </Button>
      {!isLoggedIn && (
        <p className="pt-2 text-center text-sm text-ink/65">
          {dict.pro.alreadyMember}{" "}
          <Link href="/pro/connexion" className="text-ink/70 underline-offset-4 hover:text-ink hover:underline">
            {dict.nav.login}
          </Link>
        </p>
      )}
    </form>
  );
}
