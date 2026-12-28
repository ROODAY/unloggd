import { useId, useState, type KeyboardEvent } from "react";
import { addTags, suggestTags } from "../shared/tags";

interface Props {
  tags: string[];
  known: string[];
  text: string;
  onText: (text: string) => void;
  onChange: (tags: string[]) => void;
}

export function TagInput({ tags, known, text, onText, onChange }: Props) {
  const id = useId();
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const suggestions = open ? suggestTags(known, tags, text) : [];

  function commit(input: string) {
    onChange(addTags(tags, input));
    onText("");
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter also confirms text in Japanese, Chinese and Korean keyboards; leave that alone.
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && suggestions.length > 0) {
      event.preventDefault();
      const size = suggestions.length + 1;
      setActive(((active + 1 + step + size) % size) - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      commit(suggestions[active] ?? text);
    } else if (event.key === "Tab" && !event.shiftKey && suggestions.length > 0) {
      event.preventDefault();
      commit(suggestions[Math.max(active, 0)]!);
    } else if (event.key === "Escape" && suggestions.length > 0) {
      setOpen(false);
      setActive(-1);
    } else if (event.key === "Backspace" && text === "" && tags.length > 0) {
      onChange(tags.slice(0, -1));
    }
  }

  return (
    <div className="tags">
      <div className="tag-box">
        {tags.map((tag) => (
          <span className="chip" key={tag}>
            {tag}
            <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onChange(tags.filter((t) => t !== tag))}>
              ×
            </button>
          </span>
        ))}
        <input
          id="tags"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls={id}
          aria-activedescendant={suggestions[active] ? `${id}-${active}` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="done"
          maxLength={200}
          placeholder={tags.length === 0 ? "Add a tag" : ""}
          value={text}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            const value = e.target.value;
            setOpen(true);
            setActive(-1);
            if (value.includes(",")) commit(value);
            else onText(value);
          }}
          onBlur={() => {
            setOpen(false);
            if (text.trim()) commit(text);
          }}
        />
      </div>
      <ul id={id} role="listbox" aria-label="Tag suggestions" className="suggestions" hidden={suggestions.length === 0}>
        {suggestions.map((tag, i) => (
          <li
            key={tag}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            // Keep focus in the input so its blur handler doesn't commit the half-typed text.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => commit(tag)}
          >
            {tag}
          </li>
        ))}
      </ul>
    </div>
  );
}
