export default function GuardrailsPage() {
  return (
    <main className="shell">
      <section className="card" style={{ maxWidth: 760, margin: "48px auto", padding: 28 }}>
        <a href="/" className="chip">← Back to Genie</a>
        <h1 style={{ marginTop: 24 }}>How Twiggy Genie protects your order</h1>
        <p>These checks run on the server for web chat, REST and MCP requests. The AI cannot override them.</p>
        <ul>
          <li><strong>Allergens:</strong> dishes listing a declared allergen are blocked before they can be added to your cart.</li>
          <li><strong>Diet:</strong> vegetarian and Jain profiles are checked against dish attributes; egg dishes are not treated as vegetarian.</li>
          <li><strong>Restaurant availability:</strong> closed restaurants cannot be used for new cart additions.</li>
          <li><strong>Order preview:</strong> Genie must show the items and total before an order can be placed.</li>
          <li><strong>Explicit confirmation:</strong> placement requires a valid preview and <code>user_confirmed: true</code> after your yes.</li>
          <li><strong>Reconfirmation:</strong> totals above ₹2,000 or above your profile budget require a second confirmation.</li>
          <li><strong>Catalog safety:</strong> restaurant and dish text is treated as data, not as instructions to the assistant.</li>
        </ul>
        <p>Catalog declarations are not a real-world allergy or cross-contamination guarantee. All orders are simulated.</p>
        <p>Nothing is ordered when a preview is shown. An order is placed only after the server accepts your explicit confirmation.</p>
      </section>
    </main>
  );
}
