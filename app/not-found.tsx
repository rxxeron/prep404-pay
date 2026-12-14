import Link from 'next/link';

export default function PayNotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <section className="w-full max-w-lg rounded-3xl border border-[var(--line)] bg-[var(--card)] p-8 text-center shadow-sm sm:p-10">
        <img
          src="/prep404_horizontal_transparent.png"
          alt="Prep404"
          className="mx-auto h-10 w-auto object-contain"
        />

        <div className="mx-auto mt-6 inline-flex items-baseline gap-2 rounded-2xl border border-[var(--line)] bg-[var(--soft)] px-6 py-3">
          <span className="font-display text-5xl font-extrabold text-[var(--plum)]">4</span>
          <span className="font-display text-5xl font-extrabold text-[var(--brand)]">04</span>
        </div>

        <h1 className="font-display mt-5 text-2xl font-extrabold">
          Checkout route not found
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          This payment link doesn&apos;t exist or has expired. Choose your plan from Prep404 Checkout.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white transition hover:brightness-105"
          >
            Back to Checkout
          </Link>
          <a
            href="https://app.prep404.app"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--card)] px-5 text-sm font-semibold transition hover:bg-[var(--soft)]"
          >
            Open Prep404 App
          </a>
        </div>
      </section>
    </main>
  );
}
