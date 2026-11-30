-- Keep deletion markers so an offline device or an in-flight save cannot
-- recreate a conversation after its owner deletes it.
ALTER TABLE public.ask_threads
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS ask_threads_user_deleted_idx
  ON public.ask_threads (user_id, deleted_at)
  WHERE deleted_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.preserve_ask_thread_tombstone()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL THEN
    NEW.deleted_at := OLD.deleted_at;
    NEW.title := '';
    NEW.citation_style := NULL;
    NEW.messages := '[]'::jsonb;
    NEW.files := '[]'::jsonb;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ask_threads_preserve_tombstone ON public.ask_threads;
CREATE TRIGGER ask_threads_preserve_tombstone
  BEFORE UPDATE ON public.ask_threads
  FOR EACH ROW
  EXECUTE FUNCTION public.preserve_ask_thread_tombstone();
