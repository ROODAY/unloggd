import type { ItemSummary, QueueSummary } from "../shared/types";
import { Exports } from "./Exports";

interface Props {
  queue: QueueSummary;
  onQueue: (queue: QueueSummary) => void;
  onRestore: (item: ItemSummary) => void;
}

export function Lists({ queue, onQueue, onRestore }: Props) {
  const section = (title: string, items: ItemSummary[], empty: string) => (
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
      <Exports ready={queue.ready} onQueue={onQueue} onRestore={onRestore} />
      {section("Skipped", queue.skipped, "Nothing skipped.")}
      {section("Ignored", queue.ignored, "Nothing ignored.")}
    </main>
  );
}
