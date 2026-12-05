# Models, cost, risks

Agent notes moved out of CLAUDE.md (read when working on this area).

## Models and risks (moved from the old plan.md)
- Building the app: Opus 5.5 for architecture, protocols and tricky algorithms (Excalidraw internals, layout, export writers); Sonnet 5.5 for UI and routine features; Haiku 5.5 for renames, changelog and commit messages only; Fable 5.2 only when Opus is stuck. Switch with `/model`.
- Using the app: Sonnet 5.5 for everyday diagram edits; Opus 5.5 for big diagrams built from real data and for diagram review. The app itself needs no model; Ask Claude runs `claude -p` with the model in Preferences (default Sonnet). The Ask box suggests Opus (one-off, `suggestModel`) for image rebuilds, Tidy/Polish on big drawings and architecture build requests.
- Cost (API list, per 1M tokens in/out): Haiku 5.5 $0.10/$0.50, Sonnet 5.5 $2/$10, Opus 5.5 $4/$20, Fable 5.2 $8/$40.
- Risks: image elements and `files` must persist in every save and export; draw.io export is approximate; vendor icon packs are downloaded at runtime, never redistributed; agent and user edits interleave, so agent commands apply serially by element id; Excalidraw upgrades follow `EXCALIDRAW-UPGRADE.md`.
