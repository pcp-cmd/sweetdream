-- Apply after 0000 to a separate D1 database during local acceptance.
CREATE TABLE study_revisions (
  owner TEXT PRIMARY KEY NOT NULL,
  rev INTEGER NOT NULL
);
CREATE TRIGGER study_revision_insert AFTER INSERT ON studies
BEGIN
  INSERT INTO study_revisions(owner,rev) VALUES(NEW.owner,1)
    ON CONFLICT(owner) DO UPDATE SET rev=rev+1;
END;
CREATE TRIGGER study_revision_update AFTER UPDATE ON studies
BEGIN
  INSERT INTO study_revisions(owner,rev) VALUES(NEW.owner,1)
    ON CONFLICT(owner) DO UPDATE SET rev=rev+1;
END;
CREATE TRIGGER study_revision_delete AFTER DELETE ON studies
BEGIN
  INSERT INTO study_revisions(owner,rev) VALUES(OLD.owner,1)
    ON CONFLICT(owner) DO UPDATE SET rev=rev+1;
END;
CREATE TABLE operation_receipts (
  owner TEXT NOT NULL,
  action TEXT NOT NULL,
  operation TEXT NOT NULL,
  nonce TEXT NOT NULL,
  digest TEXT NOT NULL,
  response TEXT,
  PRIMARY KEY(owner,action,operation)
);
