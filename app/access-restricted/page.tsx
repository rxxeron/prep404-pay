import Link from 'next/link';

export default function PayAccessRestrictedPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <section className="w-full max-w-lg rounded-3xl border border-[var(--line)] bg-[var(--card)] p-8 shadow-sm sm:p-10">
        <img
          src="/prep404_horizontal_transparent.png"
          alt="Prep404"
          className="h-9 w-auto object-contain"
        />
        <span className="mt-5 inline-flex rounded-full bg-[var(--bad-soft)] px-3 py-1 text-xs font-bold text-[var(--bad)]">
          403 · Access Restricted
        </span>
        <h1 className="font-display mt-3 text-2xl font-extrabold">
          Checkout session not permitted
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Please launch checkout directly from your signed-in Prep404 student workspace so your plan and invoice match your account.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <a
            href="https://app.prep404.app"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white transition hover:brightness-105"
          >
            Open Prep404 App
          </a>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--line)] px-5 text-sm font-semibold transition hover:bg-[var(--soft)]"
          >
            Checkout Home
          </Link>
        </div>
      </section>
    </main>
  );
}
