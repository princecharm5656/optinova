import Link from "next/link";
import Section from "@/components/wrapper/section";
import { Button } from "@/components/ui/button";

// Honest replacement for the old "testimonials" block: shows what the product does, with no invented quotes.
const steps = [
  {
    n: "1",
    title: "Describe your idea",
    text: "Type what you need in plain words: a caption topic, an email, or a whole business idea like \"luxury coffee brand in Karachi\".",
  },
  {
    n: "2",
    title: "Get the result in seconds",
    text: "OptiNova writes the content, or builds a business blueprint with costs, a 24-month projection, strategy and a 7-day action plan.",
  },
  {
    n: "3",
    title: "Save it and use it",
    text: "Your work is saved in your account. Copy it, come back to it later, or export a blueprint as a PDF.",
  },
];

export default function HowItWorks() {
  return (
    <Section background="base" className="py-24 md:py-32 text-text-base">
      <div className="max-w-6xl mx-auto px-6 space-y-12">
        <div className="text-center space-y-4">
          <p className="uppercase tracking-[0.3em] text-cyan-accent text-sm font-semibold">How it works</p>
          <h2 className="text-4xl md:text-5xl font-bold">
            From idea to result in{" "}
            <span className="bg-gradient-to-r from-cyan-accent via-purple-400 to-cyan-accent bg-clip-text text-transparent">three steps</span>
          </h2>
          <p className="text-text-muted max-w-2xl mx-auto">No training and no setup. Create a free account and start.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {steps.map((s) => (
            <div key={s.n} className="rounded-2xl border border-base-color bg-elevated p-8 space-y-3 transition-colors hover:border-cyan-accent/50">
              <div className="w-10 h-10 rounded-full bg-cyan-accent/15 text-cyan-accent flex items-center justify-center font-bold">{s.n}</div>
              <h3 className="text-xl font-semibold">{s.title}</h3>
              <p className="text-text-muted">{s.text}</p>
            </div>
          ))}
        </div>

        <div className="text-center">
          <Link href="/signup">
            <Button size="lg" className="bg-cyan-400 text-black font-semibold hover:bg-cyan-300">
              Try it free
            </Button>
          </Link>
        </div>
      </div>
    </Section>
  );
}
