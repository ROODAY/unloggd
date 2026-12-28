import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const STAR = "M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.1L12 17.9l-6.3 3.5L7 14.3 1.8 9.3l7.1-.9z";

const clamp = (value: number) => Math.min(5, Math.max(0.5, value));

function Row({ className }: { className: string }) {
  return (
    <span className={className} aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24">
          <path d={STAR} />
        </svg>
      ))}
    </span>
  );
}

/** Click or drag for half stars. Arrow keys step by a half; Backspace, Delete or 0 clears. */
export function StarRating({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;

  function fromPointer(event: PointerEvent) {
    const box = ref.current!.getBoundingClientRect();
    return clamp(Math.ceil(((event.clientX - box.left) / box.width) * 10) / 2);
  }

  function onKeyDown(event: KeyboardEvent) {
    const next: Record<string, () => number | null> = {
      ArrowRight: () => clamp((value ?? 0) + 0.5),
      ArrowUp: () => clamp((value ?? 0) + 0.5),
      ArrowLeft: () => (value === null || value <= 0.5 ? null : value - 0.5),
      ArrowDown: () => (value === null || value <= 0.5 ? null : value - 0.5),
      Home: () => 0.5,
      End: () => 5,
      Backspace: () => null,
      Delete: () => null,
    };
    if (!next[event.key] || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    onChange(next[event.key]!());
  }

  return (
    <div className="rating">
      <div
        ref={ref}
        className="stars"
        role="slider"
        tabIndex={0}
        aria-label="Rating"
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={value ?? 0}
        aria-valuetext={value === null ? "No rating" : `${value} out of 5 stars`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setHover(fromPointer(e));
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" || e.buttons > 0) setHover(fromPointer(e));
        }}
        onPointerUp={(e) => {
          if (e.button !== 0) return;
          onChange(fromPointer(e));
          setHover(null);
        }}
        onPointerCancel={() => setHover(null)}
        onPointerLeave={() => setHover(null)}
      >
        <Row className="stars-empty" />
        <span className="stars-clip" style={{ width: `${shown * 20}%` }}>
          <Row className="stars-full" />
        </span>
      </div>
      <output className="rating-value">{shown ? shown.toFixed(1) : "–"}</output>
      {value !== null && (
        <button type="button" className="quiet" onClick={() => onChange(null)}>
          Clear<span className="sr-only"> rating</span>
        </button>
      )}
    </div>
  );
}
