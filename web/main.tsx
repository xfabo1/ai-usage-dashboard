import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Row } from "../src/usage";

const columns = ["day", "tool", "model", "input", "output", "cacheRead", "cacheWrite"] as const;

function App() {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    fetch("/api/usage").then((r) => r.json()).then(setRows);
  }, []);

  return (
    <table>
      <thead>
        <tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.day + r.tool + r.model}>
            {columns.map((c) => <td key={c}>{r[c].toLocaleString()}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
