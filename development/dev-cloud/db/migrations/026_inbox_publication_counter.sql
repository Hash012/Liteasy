CREATE TABLE inbox_publication_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_value INTEGER NOT NULL
);

INSERT INTO inbox_publication_counter(id, last_value)
SELECT 1, COALESCE(MAX(published_sequence), 0) FROM inbox_notices;
