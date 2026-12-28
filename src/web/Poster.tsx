import type { QueueItem } from "../shared/types";

export function Poster({ item }: { item: QueueItem }) {
  return (
    <div className="poster" aria-hidden="true" style={{ "--hue": (item.movie.id * 67) % 360 } as React.CSSProperties}>
      <span>{item.movie.title}</span>
    </div>
  );
}
