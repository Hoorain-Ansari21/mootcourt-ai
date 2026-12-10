import Link from "next/link";
import { Gavel, Swords, BadgeCheck, Library, ScrollText, ArrowRight } from "lucide-react";

const FEATURES = [
  {
    icon: Swords,
    title: "An AI opponent that fights back",
    text: "The AI prosecutor (or defense) researches the case file and the law, rebuts your points and raises objections.",
  },
  {
    icon: Gavel,
    title: "A judge who checks every citation",
    text: "Cite the wrong section and the bench will catch it, quoting the actual provision and the one you should have used.",
  },
  {
    icon: Library,
    title: "Grounded in Pakistani law",
    text: "Answers come from a law library of the PPC, CrPC and Qanun-e-Shahadat, retrieved with hybrid vector + keyword search.",
  },
  {
    icon: ScrollText,
    title: "Your own case files",
    text: "Upload an FIR or case summary as PDF. A clerk agent reads it and prepares a brief before trial.",
  },
];

export default function Home() {
  return (
    <div className="space-y-16">
      <section className="grid items-center gap-10 pt-6 md:grid-cols-2">
        <div className="space-y-6">
          <p className="inline-flex items-center gap-2 rounded-full bg-gold-soft px-3 py-1 text-sm text-[#7a5a1f]">
            <BadgeCheck className="h-4 w-4" aria-hidden /> Moot court practice for law students
          </p>
          <h1 className="text-4xl leading-tight sm:text-5xl">
            Argue a real case.
            <br />
            <span className="text-gold">Against an AI court.</span>
          </h1>
          <p className="max-w-prose text-lg text-ink-soft">
            Law students rarely get to practise before a judge with an opponent who pushes back. MootCourt AI gives you
            both, and checks every argument against the Pakistan Penal Code, CrPC and Qanun-e-Shahadat.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-lg bg-ink px-5 py-3 font-medium text-parchment hover:bg-ink-soft"
            >
              Enter the courtroom <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>

        <div className="rounded-2xl border border-ink/10 bg-white p-5 shadow-sm">
          <div className="space-y-3 text-sm">
            <div className="ml-auto max-w-[85%] rounded-xl bg-navy-soft p-3">
              <p className="mb-1 text-xs font-semibold text-navy">You — Defense Counsel</p>
              My Lord, my client is charged under section 380 PPC, yet the phone was taken from a parked car…
            </div>
            <div className="max-w-[85%] rounded-xl bg-maroon-soft p-3">
              <p className="mb-1 text-xs font-semibold text-maroon">Prosecutor (AI)</p>
              My Lord, the IMEI trace leads directly to the accused, who sold the phone the very next day{" "}
              <span className="cite-chip">Case file ¶4</span>…
            </div>
            <div className="rounded-xl border border-gold/50 bg-gold-soft/50 p-3">
              <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#7a5a1f]">
                <Gavel className="h-3.5 w-3.5" aria-hidden /> The Court
              </p>
              Counsel, <span className="cite-chip">PPC s.380</span> concerns theft in a dwelling house; the charge here
              is under <span className="cite-chip">PPC s.379</span>. Proceed.
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="rounded-xl border border-ink/10 bg-white p-5">
            <Icon className="mb-3 h-6 w-6 text-gold" aria-hidden />
            <h3 className="mb-1 text-lg">{title}</h3>
            <p className="text-sm text-ink-soft">{text}</p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl bg-ink p-8 text-parchment">
        <h2 className="mb-4 text-2xl">How a trial works</h2>
        <ol className="grid gap-4 text-sm sm:grid-cols-4">
          {[
            ["1. Pick a case", "Use a sample case or upload your own FIR / case file."],
            ["2. Choose a side", "Argue as defense or prosecution. The AI takes the other side."],
            ["3. Argue", "Opening, up to five rounds of arguments, objections, and closing."],
            ["4. Judgment", "The judge decides the case and scores your advocacy out of 100."],
          ].map(([t, d]) => (
            <li key={t} className="rounded-lg bg-white/5 p-4">
              <p className="mb-1 font-serif text-base text-gold">{t}</p>
              <p className="text-parchment/80">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      <p className="text-center text-xs text-ink-soft">
        A training tool for law students. Not legal advice.
      </p>
    </div>
  );
}
