-- points-tasks-v1 (owner approved Dec 1 2026). Index only; idempotent (IF NOT EXISTS).
-- Supports the new "one claim per target account per player per UTC day" check in handleSubmit.
-- Index only: no table or data changes. signal_type 'thread' needs no schema change (TEXT column, no CHECK).
CREATE INDEX IF NOT EXISTS idx_signals_player_target_handle_day ON signals(player_id, target_handle, submitted_day);
