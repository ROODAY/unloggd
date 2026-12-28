# Letterboxd log form: observations

Observed 2026-12-28 in signed-in desktop Chrome (1482x780 viewport) on one film with no existing entry, opened with "Review or log…". Nothing was saved, and the film's Watch, Like and Rate controls were still unset afterwards.

These notes cover flow and density only. Do not copy Letterboxd's logo, name styling, icons, code or other assets.

## Layout

A centred modal, about 800px wide, over a dimmed page. The URL changes to `/film/<slug>/review/`.

- Header: "I watched…" and a close button. The markup also holds "Add to your films…" and "Edit diary entry" titles for other modes.
- Left column: poster. Right column: every field.
- Footer: one Save button, right-aligned. A Delete button exists in the markup but isn't shown for a new entry.

## Fields, in order

1. **Title and year**: static text.
2. **Diary checkbox and date**: on by default, reading "Watched on 28 Dec 2026" (today). The date is a button that opens a calendar.
3. **"I've watched this before"**: checkbox on the same row, off by default for this film.
4. **Review**: multi-line, placeholder "Add a review…", empty.
5. **Contains spoilers**: off. Hidden and disabled until the review has text. The markup includes a message for spoiler flags locked by a moderator.
6. **Tags**: text input, placeholder "eg. netflix", hint "Press Tab to complete, Enter to create".
7. **Rating**: five stars with an "0 out of 5" readout.
8. **Like**: heart toggle, off.

Tags, Rating and Like share one row. No privacy or comment-policy control was visible.

## Behaviour seen

- **Date and "watched before"**: unticking the diary checkbox changes its label to "Add to your diary?" and hides both the date and "I've watched this before". The checkbox therefore means "add to diary", not "I have seen this film". Ticking it again restores both.
- **Calendar**: weeks start on Monday. It has previous/next arrows and a month/year picker. Today is highlighted and later days are greyed out.
- **Review**: the box grows a lot on focus and the modal grows with it. It stayed tall after focus moved on. Typing one character showed a spoiler bar attached to the bottom of the box; clearing the text hid it.
- **Half stars**: hovering over the left half of a star fills half of it, and the right half fills it all. A clear (x) control appears to the left on hover.
- **Tags**: typing a comma turned the text into a chip below the input. Each chip has an x to remove it. A chip reading "p" also appeared after typing only "p"; whether that was a suggestion, a preview or a side effect of automated typing is unknown.
- **Keyboard**: with the review empty, Tab moves from Review to Tags.

## Not observed

- **Narrow layout**: Chrome ignored two requests to shrink the window, so the phone layout is unknown.
- Clicking a star or Like, avoided in case it saves immediately. The rating's keyboard control is also untested, though the markup exposes a slider.
- Enter in the tag box, Tab completion, Escape, a save shortcut, and the rest of the tab order.
- Whether "watched before" is prefilled for a film that is already logged.
- The edit form for an existing entry, and any unsaved-changes prompt.

## What we take from it

- Keep everything on one screen, with the poster beside the fields.
- Reveal the spoiler control only when there is review text.
- Hide "watched before" when there is no date.
- Accept a comma as well as Enter to create a tag.
- Differ on purpose: a dropdown of Plex dates comes before the calendar, and the main action is "Save and next".
