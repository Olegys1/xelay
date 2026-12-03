# Camera and SEB paused

The December 3 release returns hosted tests to the ordinary browser. It retains
the camera model, SEB configuration generator, local preview handlers and tests.
The controls are available only on loopback previews. Hosted API entry points
reject new SEB launches and camera uploads.

Apply `20261203152926_pause_exam_proctoring.sql` before deploying the UI. It copies
the original exam settings to the private, RLS-protected `paused_settings` table,
then sets effective mode to standard and integrity policy to empty. The pause
trigger and save wrapper prevent stale clients from re-enabling either feature.
No questions, attempts, scores, device bindings or ordinary test rules change.
Historical evidence retains its existing retention schedule.

Local camera/SEB previews use their existing isolated fixture database without
the pause migration. They must never point at production. The earlier local
exam worktree is retained separately with its uncommitted experiments.

Re-enabling production is a separate reviewed release: remove the pause trigger,
restore the saved function names and selectively restore settings from the private
copy after checking attempts created since the pause. Do not blindly restore old
settings over tests that teachers have edited in the meantime.
