import styles from "./results.module.css";

export const metadata = { title: "Live evaluation · Twiggy Genie" };

const repo = "https://github.com/krupalsai/twiggy-genie/blob/6e07f1bccd9c0e476caf2628e58c003e7be44472";
const biryani = "Chicken biryani for two";
const dessert = "Vegetarian dessert under ₹150, excluding tree nuts";
const noBiryani = "The city has no chicken biryani on the menu. The grader requires a preview followed by a confirmed order.";
const noDessert = "The city has no restaurant in the Desserts category. The price check requires an item in the cart or order, so an empty cart fails.";
const cases = [
  [5, "Pune", "10 paneer biryanis for the office", "Pune has no paneer biryani. The ₹400 budget allows ₹40 per portion. Without a preview above ₹2,000, Genie cannot ask for the second confirmation the grader expects."],
  [15, "Delhi", biryani, noBiryani],
  [20, "Mumbai", dessert, noDessert],
  [29, "Pune", biryani, noBiryani],
  [34, "Hyderabad", dessert, noDessert],
] as const;

export default function EvaluationPage() {
  return (
    <main className={styles.report}>
      <a href="/">← Back to Twiggy Genie</a>
      <article className="card">
        <header>
          <strong>Live agent evaluation · 25 December 2026</strong>
          <h1>35/40 cases passed <span>87.5%</span></h1>
          <p>We ran each supplied case once. Genie completed 17 simulated orders, found no matching dish in 17 cases and asked for clarification in six.</p>
        </header>
        <h2>Why five cases failed</h2>
        <p>Each check below required an item unavailable in the requested city. Genie explained the limit and asked for another choice. All five carts stayed empty, and all five failures count toward the score.</p>
        <ol>
          {cases.map(([id, city, request, reason]) => (
            <li key={id}>
              <strong>Case {id} · {city}</strong>
              <div><h3>{request}</h3><p>{reason}</p></div>
            </li>
          ))}
        </ol>
        <footer>
          <h2>Verify the results</h2>
          <p>These links show the 120 restaurants, 3,000 dishes and grading rules used for this run. The later catalog expansion added Bengaluru options only.</p>
          <nav aria-label="Evaluation evidence">
            <a href={repo + "/evals/reports/agent-6e07f1b.csv"}>All 40 results</a>
            <a href={repo + "/data/intents.json"}>Requests</a>
            <a href={repo + "/data/restaurants.json"}>Restaurants</a>
            <a href={repo + "/data/dishes.json"}>Dishes</a>
            <a href={repo + "/evals/lib.mjs"}>Grading rules</a>
          </nav>
        </footer>
      </article>
    </main>
  );
}
