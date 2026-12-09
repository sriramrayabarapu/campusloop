ALTER TABLE reports ADD COLUMN response_to TEXT REFERENCES reports(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS reports_response_to ON reports(response_to);
