import Link from "next/link";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, StatusPill } from "@/ui";

export const dynamic = "force-dynamic";

/** Read-only view of the master profile, the source of truth for facts and fit-score keywords. */
export default async function ProfilePage() {
  const profile = await getCrm().getProfile();
  return (
    <main className="page">
      <header className="page-header">
        <MetaLabel items={["Profile", "Read-only"]} />
        <h1 className="page-title">Master profile</h1>
        <p className="page-subtitle">
          Fit scores are built from this file. Edit it in the tailor-resume skill; change its location in{" "}
          <Link href="/settings">Settings</Link>.
        </p>
      </header>

      <div className="stack">
        {profile.ok ? (
          <>
            <Card muted>
              <MetaLabel items={["Fit keywords", `${profile.keywords.length} from profile`]} />
              <div className="chip-row">
                {[...profile.keywords]
                  .sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term))
                  .map((k) => (
                    <StatusPill key={k.term} tone={k.weight >= 3 ? "success" : k.weight === 2 ? "info" : "neutral"}>
                      {k.term}
                    </StatusPill>
                  ))}
              </div>
            </Card>
            <Card as="article">
              <MetaLabel items={[profile.path]} />
              <pre className="profile-markdown">{profile.markdown}</pre>
            </Card>
          </>
        ) : (
          <Card>
            <h2>No profile found</h2>
            <p className="page-subtitle">{profile.error}</p>
          </Card>
        )}
      </div>
    </main>
  );
}
