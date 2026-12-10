import NewCaseForm from "@/components/NewCaseForm";
import { SAMPLE_CASES } from "@/data/sample-cases";

export default function NewCasePage() {
  const samples = SAMPLE_CASES.map(({ id, title, blurb, charges, difficulty }) => ({
    id,
    title,
    blurb,
    charges,
    difficulty,
  }));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Open a new case file</h1>
        <p className="text-ink-soft">
          The Case Clerk agent will read the file, research the law and prepare a brief for your trial.
        </p>
      </div>
      <NewCaseForm samples={samples} />
    </div>
  );
}
