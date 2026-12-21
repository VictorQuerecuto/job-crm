import { MetaLabel } from "@/ui";
import { AddJobForm } from "./add-job-form";

export default function AddJobPage() {
  return (
    <main className="page">
      <header className="page-header">
        <MetaLabel items={["Feed", "Add job"]} />
        <h1 className="page-title">Add a job</h1>
        <p className="page-subtitle">
          For postings on Workday, iCIMS or company sites the feed doesn’t cover. Sync leaves these alone.
        </p>
      </header>
      <AddJobForm />
    </main>
  );
}
