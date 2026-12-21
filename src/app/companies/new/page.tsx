import { MetaLabel } from "@/ui";
import { AddCompanyForm } from "./add-company-form";

export default function AddCompanyPage() {
  return (
    <main className="page">
      <header className="page-header">
        <MetaLabel items={["Companies", "Add company"]} />
        <h1 className="page-title">Add a company</h1>
        <p className="page-subtitle">
          Paste a Greenhouse, Lever or Ashby link, or a careers page that embeds one. New boards are also found
          automatically each month from Common Crawl.
        </p>
      </header>
      <AddCompanyForm />
    </main>
  );
}
