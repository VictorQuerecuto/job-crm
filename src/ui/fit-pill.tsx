import { StatusPill } from "./index";

/** The fit-score pill on Feed cards: green for strong fits, blue for middling, neutral otherwise. */
export function FitPill({ score }: { score: number | null }) {
  if (score === null) return null;
  const tone = score >= 70 ? "success" : score >= 40 ? "info" : "neutral";
  return <StatusPill tone={tone}>Fit {score}</StatusPill>;
}
