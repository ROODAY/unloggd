import { useState } from "react";
import type { QueueItem } from "../shared/types";

/** The film's Plex poster, over a plain card that shows when there isn't one. */
export function Poster({ item }: { item: QueueItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="poster" aria-hidden="true" style={{ "--hue": (item.movie.id * 67) % 360 } as React.CSSProperties}>
      <span>{item.movie.title}</span>
      {item.movie.hasPoster && !failed && (
        <img src={`/api/items/${item.id}/poster`} alt="" onError={() => setFailed(true)} />
      )}
    </div>
  );
}
