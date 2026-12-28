import { formatDate } from "../shared/dates";
import type { ItemSummary, QueueSummary } from "../shared/types";

interface Props {
  queue: QueueSummary;
  onRestore: (item: ItemSummary) => void;
}

export function Lists({ queue, onRestore }: Props) {
  const section = (title: string, items: ItemSummary[], empty: string, ready = false) => (
    <section>
      <h2>
        {title} <span className="count">{items.length}</span>
      </h2>
      {items.length === 0 && <p className="muted">{empty}</p>}
      <ul className="list">
        {items.map((item) => (
          <li key={item.id}>
            <a href={`#/item/${item.id}`}>
              {item.title} {item.year && <span className="year">{item.year}</span>}
            </a>
            {ready && (
              <span className="muted">
                {item.watchDate ? formatDate(item.watchDate) : "No date"}
                {item.rating !== null && ` · ${item.rating} ★`}
              </span>
            )}
            <button type="button" onClick={() => onRestore(item)}>
              Return to queue<span className="sr-only">: {item.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <main className="page">
      <h1>Saved and set aside</h1>
      {section("Ready to export", queue.ready, "Films you save from the queue collect here.", true)}
      {section("Skipped", queue.skipped, "Nothing skipped.")}
      {section("Ignored", queue.ignored, "Nothing ignored.")}
    </main>
  );
}
