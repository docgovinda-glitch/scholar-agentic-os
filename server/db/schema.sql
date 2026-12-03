-- PostgreSQL Schema for Scholar OS Presentation Studio Decks
-- Enforces persistence of 5-Beat structured presentation decks, themes, and slide trees.

CREATE TABLE IF NOT EXISTS presentation_decks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(255) NOT NULL,
  topic VARCHAR(255),
  framework VARCHAR(50) DEFAULT 'Universal-5Beat',
  theme_id VARCHAR(50) DEFAULT 'sand-academic',
  custom_theme JSONB DEFAULT NULL,
  slides JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_module VARCHAR(50),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index for rapid retrieval by topic or created timestamp
CREATE INDEX IF NOT EXISTS idx_presentation_decks_created_at ON presentation_decks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_presentation_decks_topic ON presentation_decks(topic);

-- AskScholar cross-session conversation threads (matches supabase/migrations/20261113120000_ask_threads.sql + 20261130100000_ask_thread_delete_tombstones.sql)
CREATE TABLE IF NOT EXISTS public.ask_threads (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (char_length(id) BETWEEN 1 AND 80),
  title TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  citation_style TEXT,
  messages JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(messages) = 'array'),
  files JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(files) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, id),
  CONSTRAINT ask_threads_size CHECK (octet_length(messages::text) <= 3000000 AND octet_length(files::text) <= 1500000)
);

CREATE INDEX IF NOT EXISTS ask_threads_user_updated_idx
  ON public.ask_threads (user_id, updated_at DESC);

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
