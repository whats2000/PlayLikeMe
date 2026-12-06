# Spike: CDP as a backend

Measured with `uv run python spike/cdp_measure.py` on a canvas page written
for the purpose (`spike/pages/measure.html`), Windows, Chrome stable, a
display scaled to 125 %, 2026-12-06. Two runs.

## Results

| Question | Measured | Consequence for the backend |
|---|---|---|
| `devicePixelRatio` | 1.25 | Frames are device px; input is sent in CSS px = device px / 1.25 |
| Capture, 1280x692 device px, PNG | median 76 ms, p95 95 ms | |
| Capture, 1920x985 device px, PNG | median 191-199 ms, p95 217-227 ms | About 5 steps per second at full HD on a light page; heavier pages cost more |
| Same, JPEG quality 90 | 8-13 % faster | Not worth lossy frames: templates are cut from PNG captures. Use PNG |
| Is every capture a new frame? | 30 of 30, both sizes, on a page that redraws every animation frame | A visible, animating page is painted between captures. A static page was not measured; the backend gives every capture a new `seq` regardless |
| Covered by another window | still `visible`; 178 animation frames per second; 1743 px changed between two captures 1 s apart | With the background flags, a covered window keeps rendering |
| Minimised | `hidden`; 0 animation frames; one run the capture returned in 58 ms, the other it hung until the 3 s call timeout | A minimised capture is stale or never returns. Check `visibilityState` first, and time out every call |
| Restored after minimising | `visible` again; the connection had to be reopened after the timed-out call | A call that timed out leaves the socket unusable; reconnect before the next call |
| 20 clicks at random frame px, sent at frame px / dpr | 20 `pointerdown`, 20 `pointerup`, `buttons` 1, error 0 device px | The coordinate mapping is exact |
| `mouseWheel` `deltaY: 120` | the page saw `deltaY` 120 | Positive `deltaY` scrolls down; pass it through unchanged |

## Changes to the plan

- Capture cost is lower than the earlier figure of about 0.5 s on this light
  page; heavy pages still cost more. Timeouts stay at 10 s per call, and
  nothing assumes a capture rate.
- After a call times out, `Transport` is closed and `CdpBackend` reconnects
  on the next call (added to Task 3).
