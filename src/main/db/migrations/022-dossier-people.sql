-- Migration 022: Personen und Sprecherzuordnung im Patientendossier (Issue #257)
-- Purpose: people of a dossier and which speaker of a session they are. Only
-- CREATE TABLE / ADD COLUMN plus one owner row per existing dossier, no table
-- rebuild. Transcript files and sessions stay untouched.
--
-- dossiers.role_salt    — random value per dossier for role_key. Internal
--                         secret of the row, never sent to the renderer.
-- dossier_people        — people of one dossier. is_owner marks Klient:in 1,
--                         the person the dossier belongs to (exactly one,
--                         created with the dossier by DossierService).
-- person_role_numbers   — numbers a person had under earlier roles, for the
--                         way back.
-- dossier_role_counters — highest number given out per role, so that a number
--                         never goes to another person after a removal.
-- role_key              — salted hash of the normalized role, never the text:
--                         a clear name typed as a role by mistake must not
--                         survive its correction in these two tables.
-- session_speakers      — speaker → person, per session AND dossier. The two
--                         composite foreign keys reject people of another
--                         dossier and dossiers the session is not assigned to.
-- session_therapists    — speakers that are the user, for the whole session,
--                         also without a dossier. A speaker is never in both
--                         tables; the service ensures that.

ALTER TABLE dossiers ADD COLUMN role_salt TEXT NOT NULL DEFAULT '';
UPDATE dossiers SET role_salt = lower(hex(randomblob(16)));

CREATE TABLE dossier_people (
    id         TEXT PRIMARY KEY,
    dossier_id TEXT NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (length(role) BETWEEN 1 AND 40),
    number     INTEGER NOT NULL CHECK (number >= 1),
    is_owner   INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (dossier_id, role, number),
    UNIQUE (id, dossier_id)
);
CREATE UNIQUE INDEX idx_dossier_people_owner ON dossier_people(dossier_id) WHERE is_owner = 1;
INSERT INTO dossier_people (id, dossier_id, role, number, is_owner, created_at)
    SELECT lower(hex(randomblob(16))), id, 'Klient:in', 1, 1, created_at FROM dossiers;

CREATE TABLE person_role_numbers (
    person_id TEXT NOT NULL REFERENCES dossier_people(id) ON DELETE CASCADE,
    role_key  TEXT NOT NULL,
    number    INTEGER NOT NULL,
    PRIMARY KEY (person_id, role_key)
) WITHOUT ROWID;

CREATE TABLE dossier_role_counters (
    dossier_id  TEXT NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    role_key    TEXT NOT NULL,
    last_number INTEGER NOT NULL,
    PRIMARY KEY (dossier_id, role_key)
) WITHOUT ROWID;

CREATE TABLE session_speakers (
    session_id  TEXT NOT NULL,
    dossier_id  TEXT NOT NULL,
    speaker_key TEXT NOT NULL CHECK (length(speaker_key) BETWEEN 1 AND 20),
    person_id   TEXT NOT NULL,
    source      TEXT NOT NULL CHECK (source IN ('user', 'system')),
    PRIMARY KEY (session_id, dossier_id, speaker_key),
    FOREIGN KEY (session_id, dossier_id) REFERENCES session_dossiers(session_id, dossier_id) ON DELETE CASCADE,
    FOREIGN KEY (person_id, dossier_id) REFERENCES dossier_people(id, dossier_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX idx_session_speakers_person ON session_speakers(person_id, dossier_id);

CREATE TABLE session_therapists (
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    speaker_key TEXT NOT NULL CHECK (length(speaker_key) BETWEEN 1 AND 20),
    source      TEXT NOT NULL CHECK (source IN ('user', 'system')),
    PRIMARY KEY (session_id, speaker_key)
) WITHOUT ROWID;
