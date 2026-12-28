# $name

A scenario for [PlayLikeMe](https://github.com/whats2000/PlayLikeMe), a tool
for automating games through the screen. A scenario acts only on what it has
clearly recognised on screen; when it sees something it doesn't know, it stops
and says why.

## Use it

1. Install and start PlayLikeMe: see its
   [README](https://github.com/whats2000/PlayLikeMe#readme).
2. In the panel, open the scenario list at the top left, choose
   **Install from address** and paste this repository's address.
3. PlayLikeMe asks once whether you trust it. It runs after you press **Trust**.

## What is in it

- `$file`: the scenario, its states, events and actions.
- `templates/`: the pictures it looks for on screen.

Each commit on the main branch is a version of the scenario. PlayLikeMe writes
them as the scenario is built and reviewed in its panel.
